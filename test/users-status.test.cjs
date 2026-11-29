const test=require('node:test'),assert=require('node:assert/strict');
const {UsersService}=require('../src/modules/users/users.service');
const {UsersRepository}=require('../src/modules/users/users.repository');
function fixture({role='EMPLOYEE',status='ACTIVE',profile='ACTIVE',actor=true,auditFails=false}={}){
 let current=status,committed=false;const audits=[];
 const client={release(){},async query(sql,params){
  if(sql==='ROLLBACK'){current=status;return {rows:[]};}if(sql==='COMMIT'){committed=true;return {rows:[]};}
  if(sql.includes("r.name='ADMIN'"))return {rows:actor?[{id:1}]:[]};
  if(sql.includes('FROM users u JOIN role'))return {rows:[{id:2,email:'fixture@example.com',fullName:'Fixture',role,status:current,employeeId:10}]};
  if(sql.includes('FROM employees'))return {rows:[{employment_status:profile}]};
  if(sql.startsWith('UPDATE users')){current=params[1];return {rows:[{id:2,status:current}]};}
  if(sql.includes('INSERT INTO audit_logs')){if(auditFails)throw Error('Audit failed');audits.push(params);}
  return {rows:[]};}};
 const repo=new UsersRepository({connect:async()=>client});return {repo,audits,state:()=>({current,committed})};
}
test('admin can lock both HR and employee accounts and audit only the real status change',async()=>{
 for(const role of ['HR','EMPLOYEE']){const f=fixture({role});const result=await f.repo.updateHrStatus(2,'INACTIVE',1);assert.equal(result.role,role);assert.equal(result.status,'INACTIVE');assert.equal(f.state().committed,true);assert.deepEqual(JSON.parse(f.audits[0][4]),{status:'ACTIVE'});assert.deepEqual(JSON.parse(f.audits[0][5]),{status:'INACTIVE'});}
});
test('unlock requires an active linked employee profile and cannot bypass first-time verification',async()=>{
 const f=fixture({status:'INACTIVE'});assert.equal((await f.repo.updateHrStatus(2,'ACTIVE',1)).status,'ACTIVE');
 for(const opts of [{status:'INACTIVE',profile:'INACTIVE'},{status:'IN_PROCESS'}]){const rejected=fixture(opts);await assert.rejects(rejected.repo.updateHrStatus(2,'ACTIVE',1),e=>e.statusCode===409);assert.equal(rejected.state().current,opts.status);}
});
test('admin accounts are protected, active admin is rechecked and failed audits roll back',async()=>{
 for(const opts of [{role:'ADMIN'},{actor:false}]){const f=fixture(opts);await assert.rejects(f.repo.updateHrStatus(2,'INACTIVE',1),e=>e.statusCode===403);assert.equal(f.state().current,'ACTIVE');}
 const f=fixture({auditFails:true});await assert.rejects(f.repo.updateHrStatus(2,'INACTIVE',1),/Audit failed/);assert.equal(f.state().current,'ACTIVE');
});
test('service revokes sessions after locking and returns the employee role unchanged',async()=>{
 const revoked=[];const service=new UsersService({usersRepository:{findReadActorById:async()=>({id:1,role:'ADMIN',status:'ACTIVE'}),findUserById:async()=>({id:2,role:'EMPLOYEE'}),updateHrStatus:async()=>({id:2,role:'EMPLOYEE',status:'INACTIVE'})},revokeUserSessions:async id=>revoked.push(id)});
 assert.equal((await service.updateHrStatus({actorId:1,userId:2,status:'INACTIVE'})).role,'EMPLOYEE');assert.deepEqual(revoked,[2]);
 service.usersRepository.findReadActorById=async()=>({role:'ADMIN',status:'INACTIVE'});await assert.rejects(service.updateHrStatus({actorId:1,userId:2,status:'INACTIVE'}),e=>e.statusCode===403);
});
