const { AppError } = require('../../common/errors/app-error');
const {validatePolicyCreate}=require('./helpers/policy-create.validation');
const {writeAudit}=require('../audit_logs/repositories/audit.repository');
const { DEMO_VERSION, DEMO_POLICIES, DEMO_EXPLANATIONS } = require('./data/policy-demo.data');
const policyColumns=`id,code,name,description,status,created_at AS "createdAt",updated_at AS "updatedAt"`;
const source = version => version===DEMO_VERSION?'DEMO_FIXED':'STORED';
const predictionMetadata = alias => `LEFT JOIN LATERAL (
  SELECT COALESCE(a.new_value->>'modelVersion',a.new_value#>>'{model,model_id}') AS model_version
  FROM audit_logs a
  WHERE a.entity_id=${alias}.id AND a.entity_type IN ('AI_PREDICTION','DEMO_FIXED_PREDICTION') AND a.action='CREATE'
  ORDER BY a.id DESC LIMIT 1
) m ON true`;

class PolicyDemoRepository {
  constructor(pool) {this.pool=pool;}
  async assertHr(client,actorId,lock=false) {
    const {rows}=await client.query(`SELECT u.id FROM users u JOIN role r ON r.id=u.role_id
      WHERE u.id=$1 AND u.status='ACTIVE' AND r.name='HR' ${lock?'FOR SHARE OF u,r':''}`,[actorId]);
    if (!rows[0]) throw new AppError(403,'Chỉ HR ACTIVE được xem kết quả dự đoán và chính sách.');
  }
  async createPolicy(actorId,body) {
    const client=await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertHr(client,actorId,true);
      const input=validatePolicyCreate(body);
      // Serialise this API's code checks, including legacy lower-case codes.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('retention-policy-code:' || $1::text))",[input.code]);
      const duplicate=await client.query('SELECT id FROM retention_policies WHERE upper(btrim(code))=$1 LIMIT 1',[input.code]);
      if(duplicate.rows.length)throw new AppError(409,'Mã policy đã tồn tại, kể cả policy INACTIVE. Vui lòng chọn mã khác.');
      const {rows}=await client.query(`INSERT INTO retention_policies(code,name,description,status)
        VALUES($1,$2,$3,$4) RETURNING ${policyColumns}`,
        [input.code,input.name,input.description,input.status]);
      const policy=rows[0];
      await writeAudit(client,{actorId,entityType:'retention_policies',entityId:policy.id,action:'CREATE',newValue:policy});
      await client.query('COMMIT');
      return {data:policy};
    } catch(error) {
      await client.query('ROLLBACK');
      if(error.code==='23505'&&error.constraint==='retention_policies_code_key')throw new AppError(409,'Mã policy đã tồn tại. Vui lòng chọn mã khác.');
      throw error;
    } finally {client.release();}
  }
  async deletePolicy(actorId, id) {
    const client = await this.pool.connect();
    const inUse = () => new AppError(409, 'Chính sách đã được dùng trong đề xuất và không thể xóa.');
    try {
      await client.query('BEGIN');
      await this.assertHr(client, actorId, true);
      const { rows: [policy] } = await client.query(
        `SELECT ${policyColumns} FROM retention_policies WHERE id=$1 FOR UPDATE`, [id]
      );
      if (!policy) throw new AppError(404, 'Không tìm thấy chính sách.');
      const { rows: references } = await client.query(
        'SELECT 1 FROM policy_recommendations WHERE policy_id=$1 LIMIT 1', [id]
      );
      if (references.length) throw inUse();
      await client.query('DELETE FROM retention_policies WHERE id=$1', [id]);
      await writeAudit(client, {
        actorId, entityType: 'retention_policies', entityId: policy.id, action: 'DELETE', oldValue: policy
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23503') throw inUse();
      throw error;
    } finally {
      client.release();
    }
  }

  async createDemo(actorId,employeeIds) {
    const client=await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.assertHr(client,actorId,true);
      const {rows:employees}=await client.query(`SELECT e.id FROM employees e WHERE e.id=ANY($1::int[])
        AND e.employment_status='ACTIVE'
        ORDER BY e.id FOR SHARE OF e`,[employeeIds]);
      if (employees.length!==employeeIds.length) throw new AppError(409,'Mỗi nhân viên được chọn phải tồn tại và có hồ sơ ACTIVE.');
      const policies=[];
      for(const policy of DEMO_POLICIES) {
        await client.query(`INSERT INTO retention_policies(code,name,description,status)
          VALUES($1,$2,$3,'ACTIVE') ON CONFLICT(code) DO NOTHING`,
        [policy.code,policy.name,policy.description]);
        const {rows}=await client.query(`SELECT ${policyColumns} FROM retention_policies WHERE code=$1 FOR SHARE`,[policy.code]);
        if(rows[0].status!=='ACTIVE') {
          throw new AppError(409,`Chính sách ${policy.code} không ACTIVE.`);
        }
        policies.push({...rows[0],targetFactor:policy.targetFactor});
      }
      const resultIds=[];
      for(const employee of employees) {
        // Only the two illustrative features are populated. No real model is invoked.
        const {rows:inputs}=await client.query(`INSERT INTO ai_input(employee_id,overtime_hours,employee_satisfaction_score)
          VALUES($1,24,2.0) RETURNING id`,[employee.id]);
        const {rows:predictions}=await client.query(`INSERT INTO prediction_results
          (employee_id,snapshot_id,attrition_probability,risk_level,prediction_label)
          VALUES($1,$2,0.78,'HIGH',true) RETURNING id`,[employee.id,inputs[0].id]);
        const predictionId=predictions[0].id;
        await client.query(`INSERT INTO audit_logs(user_id,entity_type,entity_id,action,new_value)
          VALUES($1,'DEMO_FIXED_PREDICTION',$2,'CREATE',$3::jsonb)`,[actorId,predictionId,JSON.stringify({modelVersion:DEMO_VERSION})]);
        for(const explanation of DEMO_EXPLANATIONS) {
          await client.query(`INSERT INTO explainable(prediction_result_id,feature_name,feature_value,impact_value,impact_direction,rank_order)
            VALUES($1,$2,$3,$4,$5,$6)`,[predictionId,explanation.featureName,explanation.featureValue,explanation.impactValue,explanation.impactDirection,explanation.rankOrder]);
        }
        for(let i=0;i<policies.length;i++) {
          await client.query(`INSERT INTO policy_recommendations(prediction_result_id,policy_id,reason,priority,status,target_factor)
            VALUES($1,$2,$3,$4,'SUGGESTED',$5)`,[predictionId,policies[i].id,DEMO_POLICIES[i].reason,DEMO_POLICIES[i].priority,policies[i].targetFactor]);
        }
        resultIds.push(predictionId);
      }
      const results=[];
      for(const id of resultIds) results.push(await this.readPrediction(client,id));
      await client.query('COMMIT');
      return {dataSource:'DEMO_FIXED',modelInvoked:false,
        explanationScale:'DEMO_ILLUSTRATIVE_NOT_SHAP',
        message:'Kết quả cố định để thiết kế giao diện và policy, không phải đánh giá thực tế của nhân viên.',
        policies,results};
    } catch(error) {await client.query('ROLLBACK');throw error;}
    finally {client.release();}
  }
  async policies(actorId,id) {
    await this.assertHr(this.pool,actorId);
    const {rows}=await this.pool.query(`SELECT ${policyColumns} FROM retention_policies ${id?'WHERE id=$1':''} ORDER BY id`,id?[id]:[]);
    if(id && !rows[0]) throw new AppError(404,'Không tìm thấy chính sách.');
    return {data:id?rows[0]:rows};
  }
  async readRecommendations(client,where='',values=[]) {
    const {rows}=await client.query(`SELECT r.id,r.prediction_result_id AS "predictionResultId",r.reason,r.priority,r.status,r.created_at AS "createdAt",
      p.id AS "policyId",p.code,p.name,p.description,r.target_factor AS "targetFactor",p.status AS "policyStatus",
      e.id AS "employeeId",e.employee_code AS "employeeCode",e.full_name AS "fullName",
      pr.attrition_probability AS probability,pr.risk_level AS "riskLevel",m.model_version AS "modelVersion"
      FROM policy_recommendations r JOIN retention_policies p ON p.id=r.policy_id
      JOIN prediction_results pr ON pr.id=r.prediction_result_id JOIN employees e ON e.id=pr.employee_id
      ${predictionMetadata('pr')} ${where} ORDER BY r.id DESC`,values);
    return rows.map(row=>({id:row.id,predictionResultId:row.predictionResultId,policyId:row.policyId,
      employee:{id:row.employeeId,employeeCode:row.employeeCode,fullName:row.fullName},
      policy:{id:row.policyId,code:row.code,name:row.name,description:row.description,targetFactor:row.targetFactor,status:row.policyStatus},
      reason:row.reason,priority:row.priority,status:row.status,createdAt:row.createdAt,
      attritionProbability:Number(row.probability),riskLevel:row.riskLevel,modelVersion:row.modelVersion,dataSource:source(row.modelVersion)}));
  }
  async recommendations(actorId,id) {
    await this.assertHr(this.pool,actorId);
    const data=await this.readRecommendations(this.pool,id?'WHERE r.id=$1':'',id?[id]:[]);
    if(id&&!data[0]) throw new AppError(404,'Không tìm thấy đề xuất chính sách.');
    return {data:id?data[0]:data};
  }
  async readPrediction(client,id) {
    const {rows}=await client.query(`SELECT p.id,p.snapshot_id AS "snapshotId",
      p.attrition_probability AS "attritionProbability",p.risk_level AS "riskLevel",p.prediction_label AS "predictionLabel",p.created_at AS "createdAt",
      e.id AS "employeeId",e.employee_code AS "employeeCode",e.full_name AS "fullName",m.model_version AS "modelVersion",
      to_jsonb(i)-'employee_id' AS input
      FROM prediction_results p JOIN employees e ON e.id=p.employee_id ${predictionMetadata('p')}
      JOIN ai_input i ON i.id=p.snapshot_id AND i.employee_id=p.employee_id WHERE p.id=$1`,[id]);
    if(!rows[0]) throw new AppError(404,'Không tìm thấy kết quả dự đoán.');
    const row=rows[0];
    const {rows:explanations}=await client.query(`SELECT id,feature_name AS "featureName",feature_value AS "featureValue",
      impact_value AS "impactValue",impact_direction AS "impactDirection",rank_order AS "rankOrder"
      FROM explainable WHERE prediction_result_id=$1 ORDER BY rank_order,id`,[id]);
    return {id:row.id,snapshotId:row.snapshotId,
      employee:{id:row.employeeId,employeeCode:row.employeeCode,fullName:row.fullName},
      dataSource:source(row.modelVersion),modelVersion:row.modelVersion,
      ...(row.modelVersion===DEMO_VERSION?{modelInvoked:false,explanationScale:'DEMO_ILLUSTRATIVE_NOT_SHAP'}:{}),
      attritionProbability:Number(row.attritionProbability),riskLevel:row.riskLevel,predictionLabel:row.predictionLabel,
      createdAt:row.createdAt,input:row.input,
      explanations:explanations.map(item=>({...item,impactValue:item.impactValue==null?null:Number(item.impactValue)})),
      recommendations:await this.readRecommendations(client,'WHERE r.prediction_result_id=$1',[id])};
  }
  async prediction(actorId,id) {
    await this.assertHr(this.pool,actorId);
    return {data:await this.readPrediction(this.pool,id)};
  }
}
module.exports = { PolicyDemoRepository };
