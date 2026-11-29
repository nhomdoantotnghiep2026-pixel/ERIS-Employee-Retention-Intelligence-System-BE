const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
const {createAuthenticate}=require('../src/common/middleware/authenticate');
const {env}=require('../src/config/env');const {TOKEN_PURPOSE}=require('../src/modules/auth/helpers/auth.constants');
test('a previously issued access token stops working immediately after account locking',async()=>{
 let status='ACTIVE';const authenticate=createAuthenticate(async id=>({id,status}));
 const token=jwt.sign({sub:'2',type:TOKEN_PURPOSE.ACCESS,status:'ACTIVE',roleId:3},env.auth.jwtSecret,{expiresIn:'5m'});
 const invoke=async()=>{const req={get:()=>`Bearer ${token}`};let error;await authenticate(req,{},e=>{error=e});return {error,req};};
 assert.equal((await invoke()).error,undefined);status='INACTIVE';assert.equal((await invoke()).error.statusCode,401);status='IN_PROCESS';assert.equal((await invoke()).error.statusCode,401);
});
test('invalid token is rejected before accessing the account store',async()=>{
 let calls=0;const authenticate=createAuthenticate(async()=>{calls++;return {status:'ACTIVE'}});let error;await authenticate({get:()=> 'Bearer invalid'}, {}, e=>{error=e});assert.equal(error.statusCode,401);assert.equal(calls,0);
});
