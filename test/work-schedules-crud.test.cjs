const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {WorkSchedulesRepository}=require('../src/modules/work-schedules/work-schedules.repository');
const {WorkSchedulesService}=require('../src/modules/work-schedules/work-schedules.service');
const {prepareScheduleUpdate,validateSchedulePatch}=require('../src/modules/work-schedules/work-schedules.validation');
const {createWorkSchedulesRouter}=require('../src/modules/work-schedules/work-schedules.routes');
const old={id:16,name:'General',shift_type:'GENERAL',start_time:'08:00:00',end_time:'17:00:00',break_start:'12:00:00',break_end:'13:00:00',working_days:[1,2,3,4,5],status:'ACTIVE'};
function fixture({employee=false,attendance=false,missing=false,deny=false,auditFails=false,duplicate=false}={}){
 let deleted=false,committed=false;const calls=[];
 const client={release(){},async query(sql,params){calls.push({sql,params});
  if(sql==='COMMIT'){committed=true;return {rows:[]};}if(sql==='ROLLBACK'){deleted=false;return {rows:[]};}
  if(sql.startsWith('DELETE FROM')){deleted=true;return {rows:[]};}
  if(sql.includes('FROM users'))return {rows:deny?[]:[{id:1}]};
  if(sql.includes('FROM work_schedules WHERE id='))return {rows:missing?[]:[old]};
  if(sql.includes('FROM work_schedules WHERE upper'))return {rows:duplicate?[{id:99}]:[]};
  if(sql.includes('FROM employees WHERE'))return {rows:employee?[{id:9}]:[]};
  if(sql.includes('FROM attendance WHERE'))return {rows:attendance?[{id:45}]:[]};
  if(sql.startsWith('DELETE FROM')){deleted=true;return {rows:[]};}
  if(sql.startsWith('UPDATE work_schedules'))return {rows:[{...old,shift_type:params[0]}]};
  if(sql.includes('INSERT INTO audit_logs')&&auditFails)throw Error('Audit failed');
  return {rows:[]};}};
 const repo=new WorkSchedulesRepository({connect:async()=>client,query:async()=>({rows:[{role:'HR',status:'ACTIVE'}]})});
 return {repo,calls,state:()=>({deleted,committed})};
}
test('full edit contract normalizes shift codes and validates merged hours, breaks and days',()=>{
 const input={name:'New',shift_type:' gEnErAl ',end_time:'18:00',working_days:[1,3,5]};
 assert.deepEqual(prepareScheduleUpdate(old,false,input),{...input,shift_type:'GENERAL'});
 for(const patch of [{end_time:'07:00'},{break_start:'08:00'},{break_end:'17:00'},{working_days:[]},{working_days:[1,1]},{status:'INVALID'}])assert.throws(()=>prepareScheduleUpdate(old,false,patch));
 assert.deepEqual(prepareScheduleUpdate(old,false,{break_start:null,break_end:null}),{break_start:null,break_end:null});
 assert.throws(()=>validateSchedulePatch({attendance_policy:{}}));
});
test('unused schedule deletes atomically with a DELETE audit containing the old schedule',async()=>{
 const f=fixture();assert.deepEqual(await f.repo.remove(16,1),{id:16});assert.deepEqual(f.state(),{deleted:true,committed:true});
 const audit=f.calls.find(c=>c.sql.includes('INSERT INTO audit_logs'));assert.equal(audit.params[3],'DELETE');assert.deepEqual(JSON.parse(audit.params[4]),old);assert.equal(audit.params[5],null);
 assert(f.calls.some(c=>c.sql.includes('FOR UPDATE')));
});
test('employee or historical attendance references block deletion without unlinking anything',async()=>{
 for(const opts of [{employee:true},{attendance:true}]){const f=fixture(opts);await assert.rejects(f.repo.remove(16,1),e=>e.statusCode===409);assert.equal(f.state().deleted,false);assert(!f.calls.some(c=>c.sql.startsWith('DELETE FROM')||c.sql.startsWith('UPDATE employees')||c.sql.startsWith('UPDATE attendance')));}
});
test('missing schedules, revoked HR access and failed audits roll back deletion',async()=>{
 for(const [opts,status] of [[{missing:true},404],[{deny:true},403]]){const f=fixture(opts);await assert.rejects(f.repo.remove(16,1),e=>e.statusCode===status);assert.equal(f.state().deleted,false);}
 const f=fixture({auditFails:true});await assert.rejects(f.repo.remove(16,1),/Audit failed/);assert.deepEqual(f.state(),{deleted:false,committed:false});
});
test('delete service validates role, ID and empty body; update still rejects duplicate shift codes',async()=>{
 const f=fixture(),service=new WorkSchedulesService(f.repo);
 for(const id of ['0','-1','abc'])await assert.rejects(service.remove(1,id),e=>e.statusCode===400);
 await assert.rejects(service.remove(1,'16',{force:true}),e=>e.statusCode===400);
 const denied=new WorkSchedulesService({findActor:async()=>({role:'EMPLOYEE',status:'ACTIVE'})});await assert.rejects(denied.remove(1,'16'),e=>e.statusCode===403);
 const dup=fixture({duplicate:true});await assert.rejects(dup.repo.update(16,1,()=>({shift_type:'general'})),e=>e.statusCode===409);
});
test('DELETE route requires authentication and forwards the route ID to service',async()=>{
 const calls=[],app=express();app.use(express.json());app.use('/work-schedules',createWorkSchedulesRouter({service:{remove:async(...args)=>{calls.push(args);return {id:16};}},authenticate:(req,res,next)=>{if(!req.headers.actor)return res.sendStatus(401);req.auth={userId:1};next();}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));try{const url=`http://127.0.0.1:${server.address().port}/work-schedules/16`;assert.equal((await fetch(url,{method:'DELETE'})).status,401);const result=await fetch(url,{method:'DELETE',headers:{actor:'1'}});assert.equal(result.status,200);assert.deepEqual((await result.json()).data,{id:16});assert.equal(calls[0][1],'16');}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('employee and attendance references block all schedule updates, including status',async()=>{
 for(const opts of [{employee:true},{attendance:true}])for(const patch of [{name:'Changed'},{status:'INACTIVE'},{start_time:'09:00:00'}]){
  const f=fixture(opts);await assert.rejects(f.repo.update(16,1,()=>patch),e=>e.statusCode===409);
  assert(f.calls.some(c=>c.sql==='ROLLBACK'));assert(!f.calls.some(c=>c.sql.startsWith('UPDATE work_schedules')));
 }
});
