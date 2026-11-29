const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAnalysisPdf, reportData } = require('../src/modules/ai/helpers/ai-report.pdf');
const { AiReportService } = require('../src/modules/ai/services/ai-report.service');
const { AiController } = require('../src/modules/ai/ai.controller');

function fixture(count = 2) {
  return {
    predictionId: 100, createdAt: '2026-11-28T08:30:00Z',
    preview: { employee: { id: 55, employeeCode: 'EMP021', fullName: 'Nguyễn Thanh Tùng' }, period: { start: '2025-11-28', end: '2026-11-27' }, features: { Department: 'Customer Support', Work_Hours_Per_Week: 40, Employee_Satisfaction_Score: 3.6 } },
    reportEmployee: { positionName: 'Chuyên viên hỗ trợ khách hàng' },
    reportSurveys: [{ id: 30, title: 'Khảo sát trải nghiệm công việc' }],
    model: { score: 0.95, riskLevel: 'HIGH', model_id: 'PRIVATE_MODEL_VERSION', contributions: { Work_Hours_Per_Week: 0.1, Employee_Satisfaction_Score: -0.05 } },
    policyAnalysis: { selection: { from: '2026-08-01', to: '2026-11-27' }, recommendations: Array.from({length: count}, (_, index) => ({
      policy: { id: index + 1, code: `P0${index + 1}`, name: `Làm rõ mục tiêu công việc ${index + 1}`, description: 'Quản lý và nhân viên thống nhất thứ tự ưu tiên và tiêu chí hoàn thành.' },
      reason: 'Nhân viên mong muốn biết rõ kết quả cần đạt trước ca sáng. Chính sách giúp thống nhất ưu tiên và cách đánh giá công việc.',
      hrVerification: 'HR trao đổi với quản lý để kiểm tra nội dung hướng dẫn đầu ca.',
      evidence: [{ source: 'SURVEY', survey_id: 30, submitted_at: '2026-11-24T03:00:00Z', question_type: 'TEXT', question_text: 'Bạn mong muốn được hỗ trợ điều gì trong công việc?', answer_value: 'Tôi muốn làm rõ mục tiêu và thứ tự ưu tiên trước khi bắt đầu ca sáng.' }],
    })) },
  };
}

test('report includes exact periods and all suggested policies; omits score, threshold and version', () => {
  const report = reportData(fixture(3));
  const content = JSON.stringify(report);
  assert.equal(report.policies.length, 3);
  assert.equal(report.quotes.length, 1);
  assert.equal(report.signals[0][0].title, 'Giờ làm bình quân/tuần');
  assert.equal(report.signals[1][0].title, 'Điểm hài lòng');
  assert.match(content, /28\/11\/2025.*27\/11\/2026/);
  assert.match(content, /01\/08\/2026.*27\/11\/2026/);
  assert.match(report.policies[0].verification, /HR trao đổi với quản lý/);
  assert.match(content, /Khảo sát trải nghiệm công việc/);
  assert.doesNotMatch(content, /0\.95|HIGH|PRIVATE_MODEL_VERSION|ngưỡng|phiên bản|giới hạn truy cập/i);
});

test('short reports remain one page and long policies continue across A4 pages', async () => {
  const pdf = await renderAnalysisPdf(fixture(2));
  const pages = buffer => (buffer.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal(pages(pdf), 1);
  const large = fixture(3);
  large.policyAnalysis.recommendations[0].reason = 'Dữ liệu rất dài. '.repeat(1000);
  assert.ok(pages(await renderAnalysisPdf(large)) > 1);
  large.policyAnalysis.recommendations[0].reason = 'Dữ liệu rất dài. '.repeat(10000);
  await assert.rejects(renderAnalysisPdf(large), e => e.statusCode === 422);
});

test('missing or unreadable deployment fonts give an actionable response', async t => {
  const fs = require('node:fs');
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (typeof file === 'string' && /\.ttf$/i.test(file)) {
      throw Object.assign(new Error('Font not readable'), { code: 'EACCES' });
    }
    return original(file, ...args);
  });
  await assert.rejects(renderAnalysisPdf(fixture()), error =>
    error.statusCode === 503 && error.message.includes('backend/assets/fonts'));
});

test('no policy and unknown legacy periods are represented honestly', async () => {
  const result = fixture(0);
  result.preview.period = null;
  result.policyAnalysis.selection = null;
  result.policyAnalysis.noRecommendationReason = 'Chưa đủ bằng chứng.';
  const content = JSON.stringify(reportData(result));
  assert.match(content, /Chưa ghi nhận kỳ dữ liệu/);
  assert.match(content, /Chưa đủ bằng chứng/);
  assert.equal((await renderAnalysisPdf(result)).subarray(0,5).toString(), '%PDF-');
});

test('export propagates authorization failures, rechecks HR and never runs analysis', async () => {
  let checked = 0;
  const service = new AiReportService({ report: async (actor,id) => { assert.equal(actor,1); assert.equal(id,100); return fixture(); }, assertHr: async () => { checked++; } });
  const file = await service.export(1,100);
  assert.equal(file.filename, 'ERIS-EMP021.pdf'); assert.equal(checked,1);
  const denied = new AiReportService({ report: async () => { const e = Error('Forbidden'); e.statusCode=403; throw e; } });
  await assert.rejects(denied.export(2,100), e => e.statusCode===403);
});

test('PDF controller validates IDs, rejects extra query, and returns binary attachment', async () => {
  const controller = new AiController({ repository: { report: async () => fixture(), assertHr: async () => {} } });
  for (const req of [{params:{id:'invalid'},query:{}}, {params:{id:'100'},query:{employeeId:'99'}}]) {
    let error;
    await controller.exportPdf({...req,auth:{userId:1}}, {}, e=>{error=e;});
    assert.equal(error.statusCode,400);
  }
  const headers={}; let body;
  const res={set:(key,value)=>{headers[key]=value;},send:value=>{body=value;}};
  await controller.exportPdf({params:{id:'100'},query:{},auth:{userId:1}},res,e=>{throw e;});
  assert.equal(headers['Content-Type'],'application/pdf');
  assert.equal(headers['Content-Disposition'],'attachment; filename="ERIS-EMP021.pdf"');
  assert.ok(Buffer.isBuffer(body));
});

test('mounted PDF endpoint requires authentication, HR access and sends a private attachment', async () => {
  const express = require('express');
  const { createAiRouter } = require('../src/modules/ai/ai.routes');
  const app = express();
  const repository = {
    assertHr: async actor => { if (actor !== 1) { const e=Error('Forbidden'); e.statusCode=403; throw e; } },
    report: async actor => { await repository.assertHr(actor); return fixture(); },
  };
  app.use('/api/ai', createAiRouter({ service: {}, repository, policyRepository: {}, authenticate: (req,res,next) => {
    if (!req.headers.authorization) return res.status(401).json({message:'Authentication required'});
    req.auth={userId:req.headers.authorization === 'Bearer hr' ? 1 : 2}; next();
  } }));
  app.use((error,req,res,next)=>res.status(error.statusCode || 500).json({message:error.message}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  try {
    const url=`http://127.0.0.1:${server.address().port}/api/ai/results/100/pdf`;
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{headers:{Authorization:'Bearer employee'}})).status,403);
    const response=await fetch(url,{headers:{Authorization:'Bearer hr'}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store, private');
    assert.match(response.headers.get('content-type'),/application\/pdf/);
    assert.match(response.headers.get('content-disposition'),/attachment/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  } finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
});
