const express = require('express');
const swaggerUi = require('swagger-ui-express');
const { errorHandler } = require('./common/middleware/error-handler');
const { databasePool } = require('./config/database');
const { mailTransporter } = require('./config/mail');
const { ensureRedisConnection, redisClient } = require('./config/redis');
const { swaggerSpec } = require('./config/swagger');
const { AuthController } = require('./modules/auth/auth.controller');
const { AuthRepository } = require('./modules/auth/auth.repository');
const { createAuthRouter } = require('./modules/auth/auth.routes');
const { AuthService } = require('./modules/auth/auth.service');
const { authenticate } = require('./common/middleware/authenticate');
const { DepartmentsController } = require('./modules/departments/departments.controller');
const { DepartmentsRepository } = require('./modules/departments/departments.repository');
const { createDepartmentsRouter } = require('./modules/departments/departments.routes');
const { DepartmentsService } = require('./modules/departments/departments.service');
const { EmployeesController } = require('./modules/employees/employees.controller');
const { EmployeesRepository } = require('./modules/employees/employees.repository');
const { createEmployeesRouter } = require('./modules/employees/employees.routes');
const { EmployeesService } = require('./modules/employees/employees.service');
const { JobHistoriesRepository } = require('./modules/job-histories/job-histories.repository');
const { JobHistoriesService } = require('./modules/job-histories/job-histories.service');
const { createJobHistoriesRouter, createOwnJobHistoriesRouter } = require('./modules/job-histories/job-histories.routes');
const { PositionsController } = require('./modules/positions/positions.controller');
const { PositionsRepository } = require('./modules/positions/positions.repository');
const { createPositionsRouter } = require('./modules/positions/positions.routes');
const { PositionsService } = require('./modules/positions/positions.service');
const { SurveysController } = require('./modules/surveys/surveys.controller');
const { SurveysRepository } = require('./modules/surveys/surveys.repository');
const { createSurveysRouter } = require('./modules/surveys/surveys.routes');
const { SurveysService } = require('./modules/surveys/surveys.service');
const { UsersController } = require('./modules/users/users.controller');
const { UsersRepository } = require('./modules/users/users.repository');
const { createUsersRouter } = require('./modules/users/users.routes');
const { UsersService } = require('./modules/users/users.service');

const app = express();

app.use(express.json());
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, { explorer: true }));
const authRepository = new AuthRepository(databasePool);
const authService = new AuthService({ authRepository, mailTransporter, redisClient, ensureRedisConnection });
const authController = new AuthController(authService);
const departmentsRepository = new DepartmentsRepository(databasePool);
const departmentsService = new DepartmentsService({ departmentsRepository });
const departmentsController = new DepartmentsController(departmentsService);
const employeesRepository = new EmployeesRepository(databasePool);
const { EducationRepository } = require('./modules/employee-education/education.repository');
const { EducationService } = require('./modules/employee-education/education.service');
const educationService = new EducationService(new EducationRepository(databasePool));
const { createDistanceService } = require('./modules/distance/distance.service');
const { distanceConfig } = require('./config/distance');
const distanceService = createDistanceService(distanceConfig());
const employeesService = new EmployeesService({
  employeesRepository, distanceService, educationService,
  mailTransporter, mailFrom: require('./config/env').env.mail.from,
  initialPassword: process.env.INITIAL_USER_PASSWORD
});
const employeesController = new EmployeesController(employeesService);
const positionsRepository = new PositionsRepository(databasePool);
const positionsService = new PositionsService({ positionsRepository });
const positionsController = new PositionsController(positionsService);
const surveysRepository = new SurveysRepository(databasePool);
const surveysService = new SurveysService({ surveysRepository });
const surveysController = new SurveysController(surveysService);
const usersRepository = new UsersRepository(databasePool);
const usersService = new UsersService({ usersRepository, revokeUserSessions: userId => authService.revokeRefreshSessions(userId) });
const usersController = new UsersController(usersService);

app.get('/employee-education-demo', (_req,res) => { res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/employee-education/index.html')); });
app.use('/employee-education-demo/assets', express.static(require('node:path').join(__dirname,'../demo/employee-education'),{index:false,etag:false,setHeaders:res=>res.set('Cache-Control','no-store')}));
app.get('/employee-create-demo', (_req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(require('node:path').join(__dirname, '../demo/employee-create/index.html')); });
app.use('/employee-create-demo/assets', express.static(require('node:path').join(__dirname, '../demo/employee-create'), { index: false, etag: false, setHeaders: res => res.set('Cache-Control', 'no-store') }));
app.use('/api/distance', require('./modules/distance/distance.routes').createDistanceRouter({ authenticate, employeesService, distanceService }));

app.use('/api/auth', createAuthRouter(authController));
app.use('/api/departments', createDepartmentsRouter({ departmentsController, authenticate }));
const { createEducationRouter, createAllEducationRouter, createOwnEducationRouter } = require('./modules/employee-education/education.routes');
const jobHistoriesService = new JobHistoriesService(new JobHistoriesRepository(databasePool));
app.use('/api/employee-educations', createAllEducationRouter({ service: educationService, authenticate }));
app.use('/api/employees/me/educations', createOwnEducationRouter({ service: educationService, authenticate }));
app.use('/api/employees/me/job-histories', createOwnJobHistoriesRouter({ service: jobHistoriesService, authenticate }));
app.use('/api/employees/:employeeId/educations', createEducationRouter({ service: educationService, authenticate }));
app.use('/api/employees/:employeeId/job-histories', createJobHistoriesRouter({
  service: jobHistoriesService, authenticate
}));
app.use('/api/job-histories', createJobHistoriesRouter({
  service: jobHistoriesService, authenticate
}));
app.use('/api/employees', createEmployeesRouter({ employeesController, authenticate }));
app.use('/api/positions', createPositionsRouter({ positionsController, authenticate }));
const { WorkSchedulesRepository } = require('./modules/work-schedules/work-schedules.repository');
const { WorkSchedulesService } = require('./modules/work-schedules/work-schedules.service');
const { createWorkSchedulesRouter, createScheduleAssignmentsRouter } = require('./modules/work-schedules/work-schedules.routes');
const workSchedulesService=new WorkSchedulesService(new WorkSchedulesRepository(databasePool));
app.use('/api/employees',createScheduleAssignmentsRouter({service:workSchedulesService,authenticate}));
app.use('/api/work-schedules',createWorkSchedulesRouter({service:workSchedulesService,authenticate}));
app.use('/api/surveys', createSurveysRouter({ surveysController, authenticate }));
app.use('/api/users', createUsersRouter({ usersController, authenticate }));
const { PolicyDemoRepository } = require('./modules/prediction_results/policy-demo.repository');
const { createPolicyDemoRouter } = require('./modules/prediction_results/policy-demo.routes');
app.use('/api', createPolicyDemoRouter({ repository: new PolicyDemoRepository(databasePool), authenticate }));
app.get('/policy-demo', (_req,res) => {res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/portal/policy-demo.html'));});
app.get('/leave-demo', (_req,res) => {res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/portal/leave-demo.html'));});
app.get('/work-schedules-demo', (_req,res) => {res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/portal/work-schedules-demo.html'));});
app.get('/attendance-import-demo', (_req,res) => {res.set('Cache-Control','no-store');res.redirect('/attendance-demo');});
app.use('/attendance-import-demo/assets', express.static(require('node:path').join(__dirname,'../demo/attendance-import'),{index:false,etag:false,setHeaders:res=>res.set('Cache-Control','no-store')}));
app.get('/survey-demo', (_req,res) => {res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/portal/survey-demo.html'));});
const { AuditReadRepository } = require('./modules/audit_logs/audit-read.repository');
const { AuditReadService } = require('./modules/audit_logs/audit-read.service');
const { createAuditReadRouter } = require('./modules/audit_logs/audit-read.routes');
const auditReadService = new AuditReadService(new AuditReadRepository(databasePool));
app.use('/api/audit-logs', createAuditReadRouter({ service: auditReadService, authenticate }));

app.get('/health', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});


const { createAttendanceService } = require('./modules/attendance/attendance.service');
const { AttendanceRepository } = require('./modules/attendance/attendance.repository');
const { AttendanceImportService } = require('./modules/attendance/services/attendance-import.service');
const { AttendanceImportRepository } = require('./modules/attendance/repositories/attendance-import.repository');
const { attendanceConfig } = require('./modules/attendance/helpers/attendance.config');
const { CompanyLocationStore } = require('./modules/attendance/repositories/company-location.store');
const { AttendanceCalendarStore } = require('./modules/attendance/repositories/attendance-calendar');
const { LeaveRequestsRepository } = require('./modules/attendance/repositories/leave-requests.repository');
const attendanceSettings = attendanceConfig();
const companyLocationStore = new CompanyLocationStore({
  redisClient, ensureRedisConnection,
  fallback: { latitude: attendanceSettings.attendance.latitude, longitude: attendanceSettings.attendance.longitude,
    address: process.env.COMPANY_LOCATION_LABEL || 'FPT University HCMC' }
});
const attendanceCalendarStore = new AttendanceCalendarStore({ databasePool, materializeAttendance:false });
const legacyAttendanceService = createAttendanceService(attendanceSettings, new AttendanceRepository(databasePool), undefined, companyLocationStore, attendanceCalendarStore, new LeaveRequestsRepository(databasePool));
const attendanceService = new AttendanceImportService(new AttendanceImportRepository(databasePool));
const { AttendanceController } = require('./modules/attendance/attendance.controller');
const attendanceController = new AttendanceController(attendanceService);

const companyDemoPath = require('node:path').join(__dirname, '../demo/company-location');
app.get('/company-location-demo', (_req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(require('node:path').join(companyDemoPath, 'index.html')); });
app.use('/company-location-demo/assets', express.static(companyDemoPath, { index: false, etag: false, setHeaders: res => res.set('Cache-Control', 'no-store') }));
const {createHolidayRouter}=require('./modules/holidays/holidays.service');
for(const prefix of ['/api/holidays','/api/attendance/holidays','/api/v1/attendance/holidays']) app.use(prefix,createHolidayRouter({pool:databasePool,authenticate}));
for (const prefix of ['/api/v1/attendance','/api/attendance']) {
  app.use(prefix, require('./modules/attendance/legacy/attendance-legacy.routes').createAttendanceLegacyRouter({service:legacyAttendanceService,authenticate,databasePool}));
  app.use(prefix, require('./modules/attendance/attendance.routes').createAttendanceRouter({service:attendanceService,attendanceController,authenticate,databasePool}));
}
const path = require('node:path');
for (const [route, directory] of [['/demo', 'portal'], ['/attendance-demo', 'attendance']]) {
  const folder = path.join(__dirname, '../demo', directory);
  app.get(route, (_req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(path.join(folder, 'index.html')); });
  app.use(route + '/assets', express.static(folder, { index: false, etag: false, setHeaders: res => res.set('Cache-Control', 'no-store') }));
}
const { AiRepository } = require('./modules/ai/ai.repository');
const { AiService } = require('./modules/ai/ai.service');
const { AiClient, aiConfig } = require('./modules/ai/providers/ai.client');
const { createAiRouter } = require('./modules/ai/ai.routes');
const aiRepository = new AiRepository(databasePool);
const aiService = new AiService({ repository: aiRepository, client: new AiClient(aiConfig()) });
const { AiController } = require('./modules/ai/ai.controller');
const { UnifiedAnalysis, OllamaProvider } = require('./modules/ai/services/ai-unified.service');
const { E5Provider } = require('./modules/ai/providers/ai-e5.provider');
const { AiPolicyRepository } = require('./modules/ai/repositories/ai-policy.repository');
const { OpenAiPolicy } = require('./modules/ai/providers/ai-policy.openai');
const aiPolicyRepository = new AiPolicyRepository(databasePool, aiRepository, new OpenAiPolicy());
const aiController = new AiController({
  service: aiService, repository: aiRepository, policyRepository: aiPolicyRepository,
  unified: new UnifiedAnalysis(aiService, aiRepository, { provider: new OllamaProvider(), retriever: new E5Provider() }),
  demo: new UnifiedAnalysis(aiService, aiRepository, { provider: new OllamaProvider(), retriever: null })
});
app.use('/api/ai', createAiRouter({ service: aiService, repository: aiRepository, aiController, policyRepository: aiPolicyRepository, authenticate }));
app.get('/ai-analysis-demo', (_req,res) => { res.set('Cache-Control','no-store'); res.sendFile(require('node:path').join(__dirname,'../demo/portal/ai-analysis-demo.html')); });
app.get('/ai-demo', (_req,res) => { res.set('Cache-Control','no-store'); res.sendFile(require('node:path').join(__dirname,'../demo/portal/ai-demo.html')); });

const { CareerProfileRepository } = require('./modules/career-profile/career-profile.repository');
const { CareerProfileService } = require('./modules/career-profile/career-profile.service');
const { createCareerProfileRouter } = require('./modules/career-profile/career-profile.routes');
app.use('/api', createCareerProfileRouter({
  service: new CareerProfileService(new CareerProfileRepository(databasePool)), authenticate
}));
const { LeaveRecordsRepository } = require('./modules/leave-records/leave-records.repository');
const { LeaveRecordsService } = require('./modules/leave-records/leave-records.service');
const { createLeaveRecordsRouter } = require('./modules/leave-records/leave-records.routes');
const leaveRecordsService = new LeaveRecordsService(new LeaveRecordsRepository(databasePool));
app.use('/api', createLeaveRecordsRouter({ service: leaveRecordsService, authenticate }));
app.get('/career-goals-demo', (_req,res) => {res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/career-goals/index.html'));});
app.use('/career-goals-demo/assets', express.static(require('node:path').join(__dirname,'../demo/career-goals'),{index:false,etag:false,setHeaders:res=>res.set('Cache-Control','no-store')}));
app.use('/api/policy-agent',require('./modules/policy-agent/policy-agent.service').router({pool:databasePool,authenticate}));
app.get('/policy-agent-demo',(_req,res)=>{res.set('Cache-Control','no-store');res.sendFile(require('node:path').join(__dirname,'../demo/policy-agent/index.html'));});
app.use('/policy-agent-demo/assets',express.static(require('node:path').join(__dirname,'../demo/policy-agent'),{index:false,etag:false}));
app.use(errorHandler);

module.exports = { app, attendanceService, workSchedulesService };
