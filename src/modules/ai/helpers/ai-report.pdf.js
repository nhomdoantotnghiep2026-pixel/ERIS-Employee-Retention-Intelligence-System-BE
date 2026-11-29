const path = require('node:path');
const PDFDocument = require('pdfkit');
const { AppError } = require('../../../common/errors/app-error');

const fontRoot = path.join(__dirname, '../../../../assets/fonts');
const featureNames = {
  Department: 'Phòng ban', Gender: 'Giới tính', Age: 'Tuổi', Hire_Date: 'Ngày vào làm',
  Years_At_Company: 'Thâm niên', Education_Level: 'Học vấn', Monthly_Salary: 'Lương tháng (USD)',
  Work_Hours_Per_Week: 'Giờ làm bình quân/tuần', Overtime_Hours: 'Giờ tăng ca',
  Sick_Days: 'Số ngày nghỉ', Promotions: 'Số lần thăng chức', Employee_Satisfaction_Score: 'Điểm hài lòng',
};
const text = value => value == null || value === '' ? 'Chưa ghi nhận' : String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').normalize('NFC');

function date(value, includeTime = false) {
  if (!value) return 'Chưa ghi nhận';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return value.split('-').reverse().join('/');
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return 'Chưa ghi nhận';
  return new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', ...(includeTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}) }).format(parsed);
}

function period(value) {
  return value?.start && value?.end ? `Từ ngày ${date(value.start)} đến ngày ${date(value.end)}` : 'Chưa ghi nhận kỳ dữ liệu trong kết quả đã lưu';
}

function answer(evidence) {
  const value = evidence.answer_value;
  if (value && typeof value === 'object' && Array.isArray(value.selectedCodes)) {
    return value.selectedCodes.map(code => evidence.answer_config?.options?.find(item => item.code === code)?.label || code).join('; ');
  }
  if (typeof value === 'number' && evidence.question_type === 'RATING') {
    const labels = evidence.answer_config?.labels;
    return labels?.[value - 1] || ['Rất không hài lòng', 'Không hài lòng', 'Bình thường', 'Hài lòng', 'Rất hài lòng'][value - 1] || String(value);
  }
  return text(value);
}

function evidenceText(item, surveys) {
  const evidence = item.evidence?.find(e => String(e.source).toUpperCase() === 'SURVEY') || item.evidence?.[0];
  if (!evidence) return 'Chưa có dẫn chứng được lưu kèm đề xuất.';
  if (String(evidence.source).toUpperCase() === 'SURVEY') {
    const title = surveys.find(s => Number(s.id) === Number(evidence.survey_id))?.title || `Khảo sát #${evidence.survey_id}`;
    return `${title} - ${date(evidence.submitted_at)}\n${text(evidence.question_text)}\nTrả lời: ${answer(evidence)}${evidence.comment ? '\nGhi chú: ' + text(evidence.comment) : ''}`;
  }
  if (String(evidence.source).toUpperCase() === 'ATTENDANCE') {
    const monthly = Boolean(evidence.month);
    const metrics = monthly
      ? [['Thời gian làm', 'workingMinutes'], ['Tăng ca', 'overtimeMinutes'], ['Đi muộn', 'lateMinutes'], ['Về sớm', 'earlyMinutes']]
      : [['Thời gian làm', 'working_minutes'], ['Tăng ca', 'overtime_minutes'], ['Đi muộn', 'late_mins'], ['Về sớm', 'early_mins']];
    const values = metrics.map(([label, key]) => `${label}: ${Number.isFinite(Number(evidence[key])) && evidence[key] != null ? evidence[key] + ' phút' : 'chưa ghi nhận'}`);
    const missing = Object.values(evidence.missingMetricCounts || {}).some(count => count > 0);
    return `${monthly ? 'Tháng ' + evidence.month + ' (' + evidence.recordedDays + ' ngày có bản ghi)' : 'Ngày ' + date(evidence.work_date)}. ${values.join('; ')}.${missing ? ' Có bản ghi thiếu chỉ số trong tháng.' : ''}`;
  }
  const label = evidence.label || featureNames[evidence.feature] || evidence.feature || evidence.source;
  const measurement = evidence.period && typeof evidence.period === 'object' ? period(evidence.period) : date(evidence.period);
  return `${text(label)}: ${text(evidence.value)} ${evidence.unit || ''}. ${measurement}`;
}

// Build only from persisted analysis: never infer an issue or rerun an agent for export.
function reportBlocks(result) {
  const preview = result.preview || {};
  const employee = { ...result.reportEmployee, ...preview.employee };
  const recommendations = result.policyAnalysis?.recommendations || [];
  const blocks = [];
  const add = (kind, value) => blocks.push({ kind, text: text(value) });
  add('brand', 'ERIS / PHÂN TÍCH NHÂN SỰ');
  add('title', 'PHIẾU PHÂN TÍCH NHÂN SỰ\n& ĐỀ XUẤT HỖ TRỢ');
  add('meta', `Mã báo cáo: ERIS-${result.predictionId}   |   Ngày phân tích: ${date(result.model?.completedAt || result.createdAt, true)}`);
  add('section', '01  THÔNG TIN NHÂN VIÊN');
  add('body', `Họ tên: ${text(employee.fullName)}    |    Mã nhân viên: ${text(employee.employeeCode)}`);
  add('body', `Phòng ban trong snapshot: ${text(preview.features?.Department || employee.departmentName)}\nChức danh hiện tại: ${text(employee.positionName)}`);
  add('body', `Kỳ dữ liệu model: ${period(preview.period)}`);
  const selection = result.policyAnalysis?.selection;
  if (selection?.from && selection?.to && (selection.from !== preview.period?.start || selection.to !== preview.period?.end)) {
    add('body', `Kỳ khảo sát/chấm công bổ sung: ${period({ start: selection.from, end: selection.to })}`);
  }
  add('section', '02  YẾU TỐ ẢNH HƯỞNG CHÍNH');
  const factors = Object.entries(result.model?.contributions || {}).filter(([, impact]) => typeof impact === 'number' && Number.isFinite(impact) && impact !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
  for (const [key, impact] of factors) {
    const raw = preview.features?.[key];
    const value = key === 'Hire_Date' ? date(raw) : typeof raw === 'number' ? raw.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : text(raw);
    add('body', `${featureNames[key] || key}: ${value} - ${impact > 0 ? 'góp phần tăng' : 'góp phần giảm'} kết quả dự đoán.`);
  }
  if (!factors.length) add('body', 'Chưa có dữ liệu yếu tố ảnh hưởng được lưu.');
  add('section', '03  GHI NHẬN TỪ DỮ LIỆU');
  if (recommendations.length) recommendations.forEach((item, index) => add('body', `${index + 1}. ${text(item.reason)}`));
  else add('body', result.policyAnalysis?.noRecommendationReason || 'Chưa có ghi nhận từ agent được lưu kèm kết quả này.');
  add('section', '04  ĐỀ XUẤT HỖ TRỢ');
  recommendations.forEach((item, index) => {
    add('policy', `${index + 1}. ${item.policy?.code ? item.policy.code + ' - ' : ''}${text(item.policy?.name)}`);
    add('body', text(item.policy?.description));
    add('evidence', `Dẫn chứng: ${evidenceText(item, result.reportSurveys || [])}`);
    add('body', `HR cần xác minh: ${text(item.hrVerification).replace(/^HR cần xác minh\s*:?\s*/i, '')}`);
  });
  if (!recommendations.length) add('body', 'Không có chính sách được gợi ý trong kết quả đã lưu.');
  return blocks;
}

async function renderAnalysisPdf(result) {
  const blocks = reportBlocks(result);
  if (blocks.reduce((sum, block) => sum + block.text.length, 0) > 100000) throw new AppError(422, 'Nội dung báo cáo quá dài để xuất một trang A4.');
  const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true, autoFirstPage: true, info: { Title: 'Phiếu phân tích nhân sự và đề xuất hỗ trợ', Author: 'ERIS' } });
  doc.registerFont('Regular', path.join(fontRoot, 'NotoSans-Regular.ttf'));
  doc.registerFont('Bold', path.join(fontRoot, 'NotoSans-Bold.ttf'));
  const chunks = [];
  const completed = new Promise((resolve, reject) => { doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  const width = doc.page.width - 72;
  const style = (kind, base) => ({
    brand: { font: 'Bold', size: 9, before: 0, after: 7, color: '#C2410C' },
    title: { font: 'Bold', size: 18, before: 0, after: 8, color: '#0F172A' },
    meta: { font: 'Regular', size: 9, before: 0, after: 5, color: '#475569' },
    section: { font: 'Bold', size: base + 0.5, before: 12, after: 6, color: '#C2410C' },
    policy: { font: 'Bold', size: base, before: 7, after: 4, color: '#0F172A' },
    body: { font: 'Regular', size: base, before: 0, after: 5, color: '#1E293B' },
    evidence: { font: 'Regular', size: base - 0.5, before: 0, after: 6, color: '#475569' },
  }[kind]);
  const measure = base => blocks.map(block => {
    const s = style(block.kind, base);
    doc.font(s.font).fontSize(s.size);
    return { ...block, ...s, height: doc.heightOfString(block.text, { width: width - (block.kind === 'evidence' ? 16 : 0), lineGap: 1.5 }) };
  });
  let layout;
  for (const base of [11, 10.5, 10, 9.5]) {
    const candidate = measure(base);
    if (candidate.reduce((sum, block) => sum + block.height + block.before + block.after, 0) <= doc.page.height - 72) { layout = candidate; break; }
  }
  if (!layout) {
    doc.end(); await completed;
    throw new AppError(422, 'Toàn bộ đề xuất và dẫn chứng không vừa một trang A4 ở cỡ chữ dễ đọc. Báo cáo không được cắt bớt nội dung; cần chọn kết quả ngắn hơn hoặc cho phép nhiều trang.');
  }
  let y = 36;
  doc.rect(36, 25, 38, 3).fill('#F97316');
  for (const block of layout) {
    y += block.before;
    if (block.kind === 'section') doc.moveTo(36, y - 4).lineTo(doc.page.width - 36, y - 4).strokeColor('#E2E8F0').lineWidth(0.6).stroke();
    const inset = block.kind === 'evidence' ? 8 : 0;
    if (inset) doc.roundedRect(36, y - 2, width, block.height + 4, 4).fill('#F1F5F9');
    doc.font(block.font).fontSize(block.size).fillColor(block.color).text(block.text, 36 + inset, y, { width: width - inset * 2, lineGap: 1.5 });
    y += block.height + block.after;
  }
  if (doc.bufferedPageRange().count !== 1) {
    doc.end(); await completed;
    throw new AppError(422, 'Nội dung vượt quá một trang A4; chưa xuất file để tránh thiếu thông tin.');
  }
  doc.end();
  return completed;
}

module.exports = { renderAnalysisPdf, reportBlocks };
