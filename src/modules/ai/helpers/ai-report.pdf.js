const path = require('node:path');
const fs = require('node:fs');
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


function number(value, decimals = 2) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('vi-VN', { maximumFractionDigits: decimals })
    : '—';
}

function reportData(result) {
  const preview = result.preview || {};
  const employee = { ...result.reportEmployee, ...preview.employee };
  const features = preview.features || {};
  const recommendations = result.policyAnalysis?.recommendations || [];
  const hire = [date(features.Hire_Date), Number.isFinite(features.Years_At_Company) && `(Thâm niên ${number(features.Years_At_Company)} năm)`].filter(Boolean).join(' ');
  const salary = Number.isFinite(preview.monthlySalaryVnd) ? `${number(preview.monthlySalaryVnd, 0)} VND/tháng`
    : Number.isFinite(features.Monthly_Salary) ? `${number(features.Monthly_Salary)} USD/tháng` : 'Chưa ghi nhận';
  const surveys = recommendations.flatMap(item => item.evidence || []).filter(e => String(e.source).toUpperCase() === 'SURVEY');
  const surveyKey = e => JSON.stringify([e.survey_id, e.submitted_at, e.question_text, e.answer_value, e.comment]);
  const quotes = [...new Map(surveys.map(e => [surveyKey(e), e])).values()].slice(0, 2);
  const factors = Object.entries(result.model?.contributions || {})
    .filter(([, impact]) => Number.isFinite(impact) && impact !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const signals = [true, false].map(increases => factors
    .filter(([, impact]) => (impact > 0) === increases)
    .slice(0, 2)
    .map(([key]) => {
      const raw = features[key];
      const value = key === 'Hire_Date' ? date(raw) : typeof raw === 'number' ? number(raw) : text(raw);
      return { title: featureNames[key] || key, body: `${value} · Góp phần ${increases ? 'tăng' : 'giảm'} kết quả dự đoán.` };
    }));
  const periods = [`Kỳ dữ liệu model: ${period(preview.period)}`];
  const selection = result.policyAnalysis?.selection;
  if (selection?.from && selection?.to && (selection.from !== preview.period?.start || selection.to !== preview.period?.end)) {
    periods.push(`Kỳ khảo sát/chấm công: ${period({ start: selection.from, end: selection.to })}`);
  }
  return {
    employeeCode: text(employee.employeeCode),
    reportDate: date(result.model?.completedAt || result.createdAt),
    rows: [
      ['Họ và tên', text(employee.fullName), 'Mã nhân viên', text(employee.employeeCode)],
      ['Chức danh', text(employee.positionName), 'Phòng ban', text(features.Department || employee.departmentName)],
      ['Ngày vào làm', hire, 'Mức thu nhập', salary],
      ['Thời gian làm việc', `${number(features.Work_Hours_Per_Week)} giờ/tuần · Tăng ca (OT): ${number(features.Overtime_Hours)} giờ`, 'Đánh giá & Kỷ luật', `Hài lòng ${number(features.Employee_Satisfaction_Score)} / 5 · ${number(features.Sick_Days)} ngày nghỉ ghi nhận`],
    ],
    periods, signals,
    quotes: quotes.map(e => ({
      label: `Ý kiến nhân viên trong khảo sát (${date(e.submitted_at)}):`,
      body: evidenceText({ evidence: [e] }, result.reportSurveys || [])
    })),
    policies: recommendations.map(item => ({
      code: text(item.policy?.code),
      name: text(item.policy?.name),
      description: text(item.policy?.description),
      reason: item.reason ? text(item.reason) : null,
      verification: item.hrVerification ? text(item.hrVerification).replace(/^HR cần xác minh\s*:?\s*/i, '') : null,
      evidence: item.evidence?.length && !(item.evidence || []).some(e => quotes.some(q => surveyKey(q) === surveyKey(e)))
        ? evidenceText(item, result.reportSurveys || []) : null,
    })),
    emptyPolicies: result.policyAnalysis?.noRecommendationReason || 'Chưa có chính sách được đề xuất trong phiên đã lưu.',
  };
}

function registerReportFonts(doc) {
  const pairs = [
    [process.env.ERIS_PDF_ARIAL_REGULAR, process.env.ERIS_PDF_ARIAL_BOLD],
    ...(process.env.WINDIR ? [[path.join(process.env.WINDIR, 'Fonts', 'arial.ttf'), path.join(process.env.WINDIR, 'Fonts', 'arialbd.ttf')]] : []),
    ['/usr/share/fonts/truetype/msttcorefonts/Arial.ttf', '/usr/share/fonts/truetype/msttcorefonts/Arial_Bold.ttf'],
    ['/usr/share/fonts/truetype/msttcorefonts/arial.ttf', '/usr/share/fonts/truetype/msttcorefonts/arialbd.ttf'],
    [path.join(fontRoot, 'NotoSans-Regular.ttf'), path.join(fontRoot, 'NotoSans-Bold.ttf')],
    ['/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf', '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf'],
    ['/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf'],
    ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'],
  ];
  for (const [regularPath, boldPath] of pairs) {
    if (!regularPath || !boldPath) continue;
    try {
      const regular = fs.readFileSync(regularPath);
      const bold = fs.readFileSync(boldPath);
      doc.registerFont('Regular', regular);
      doc.registerFont('Bold', bold);
      return;
    } catch (error) {
      if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error;
    }
  }
  throw new AppError(503, 'Máy chủ thiếu cặp font Regular/Bold để xuất PDF. Kiểm tra backend/assets/fonts hoặc cấu hình ERIS_PDF_ARIAL_REGULAR và ERIS_PDF_ARIAL_BOLD.');
}

async function renderAnalysisPdf(result) {
  const report = reportData(result);
  if (JSON.stringify(report).length > 100000) throw new AppError(422, 'Nội dung báo cáo vượt giới hạn xuất PDF.');
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: {
    Title: 'Phiếu phân tích nhân sự & đề xuất hỗ trợ', Author: 'ERIS'
  } });
  registerReportFonts(doc);
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const left = 42.5;
  const width = doc.page.width - left * 2;
  const half = width / 2;
  const black = '#000000';

  const pageBottom = doc.page.height - 36;

  function layout(base, draw, paginate = false) {
    const gap = base >= 9.5 ? 1.6 : 0.85;
    const padding = base >= 9.5 ? 7.5 : 5;
    const line = (x1, y1, x2, y2, stroke = 0.65) => {
      if (draw) doc.moveTo(x1, y1).lineTo(x2, y2).strokeColor(black).lineWidth(stroke).stroke();
    };
    const rectangle = (x, y, w, h) => {
      if (draw) doc.rect(x, y, w, h).strokeColor(black).lineWidth(0.65).stroke();
    };
    function write(value, x, y, w, { bold = false, size = base, align = 'left', measureOnly = false } = {}) {
      doc.font(bold ? 'Bold' : 'Regular').fontSize(size).fillColor(black);
      const options = { width: w, lineGap: gap, align };
      const height = doc.heightOfString(value, options);
      if (draw && !measureOnly) doc.text(value, x, y, options);
      return height;
    }
    function section(value, y) {
      const last = y + write(value, left, y, width, { bold: true, size: 13 });
      line(left, last + 5, left + width, last + 5);
      return last + 12;
    }
    function tableRow(cells, widths, y, minHeight = 0) {
      let x = left;
      const height = Math.max(minHeight, ...cells.map((cell, index) => {
        const w = widths[index];
        const h = write(cell.value, x + padding, y + 5, w - padding * 2, cell) + 10;
        x += w;
        return h;
      }));
      rectangle(left, y, width, height);
      x = left;
      for (const w of widths.slice(0, -1)) {
        x += w;
        line(x, y, x, y + height);
      }
      return y + height;
    }

    function nextPage() {
      doc.addPage();
      write('ERIS', left, 34, 60, { bold: true });
      write(`Mã hồ sơ: ERIS-${report.employeeCode} · ${doc.bufferedPageRange().count}`, left + 64, 34, width - 64, { align: 'right' });
      line(left, 54, left + width, 54);
      return 65;
    }

    function writePaged(value, x, y, w, options, newPage, bottom = pageBottom) {
      const measure = part => write(part, x, y, w, { ...options, measureOnly: true });
      let remaining = value;
      while (measure(remaining) > bottom - y) {
        const chars = Array.from(remaining);
        let low = 0;
        let high = chars.length;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (measure(chars.slice(0, mid).join('')) <= bottom - y) low = mid;
          else high = mid - 1;
        }
        if (low > 0) {
          let cut = low;
          // Prefer the last word break, but split an unusually long token when needed.
          while (cut > 0 && !/\s/.test(chars[cut - 1])) cut--;
          if (cut < low / 2) cut = low;
          write(chars.slice(0, cut).join('').trimEnd(), x, y, w, options);
          remaining = chars.slice(cut).join('').trimStart();
        }
        y = newPage();
      }
      return y + write(remaining, x, y, w, options);
    }

    write('ERIS', left, 34, 60, { bold: true });
    write(`Mã hồ sơ: ERIS-${report.employeeCode}`, left + width - 128, 34, 128, { align: 'right' });
    write(`Ngày lập: ${report.reportDate}`, left + width - 128, 48, 128, { align: 'right' });
    write('PHIẾU PHÂN TÍCH NHÂN SỰ & ĐỀ XUẤT HỖ\nTRỢ', left, 51, 430, { size: 18, bold: true });
    line(left, 102, left + width, 102, 1.5);
    let y = section('1. THÔNG TIN NHÂN SỰ & DỮ LIỆU CÔNG VIỆC', 111);
    const employeeWidths = [87, half - 87, 87, half - 87];
    for (const [index, fields] of report.rows.entries()) {
      y = tableRow(fields.map((value, i) => ({ value, bold: i % 2 === 0 || index < 2 })), employeeWidths, y, 23);
    }
    for (const item of report.periods) y += write(item, left, y + 3, width, { size: base - 0.5 }) + 3;
    y = section('2. TÍN HIỆU GHI NHẬN & DẪN CHỨNG KHẢO SÁT', y + 9);
    y = tableRow([
      { value: 'TÍN HIỆU CẦN LƯU Ý', bold: true },
      { value: 'ĐIỂM TỰA GIỮ CHÂN', bold: true },
    ], [half, half], y, 23);

    const inner = half - padding * 2;
    const columnEnds = report.signals.map((items, index) => {
      const x = left + half * index + padding;
      let next = y + 7;
      if (!items.length) next += write('Chưa có tín hiệu được ghi nhận.', x, next, inner);
      for (const item of items) {
        next += write(`• ${item.title}`, x, next, inner, { bold: true }) + 3;
        next += write(item.body, x + 7, next, inner - 7) + 6;
      }
      return next;
    });
    const quoteStart = Math.max(...columnEnds) + 4;
    const quoteEnds = (paginate ? [] : report.quotes).map((item, index) => {
      const x = left + half * index + padding;
      line(x, quoteStart, x + inner, quoteStart);
      const top = quoteStart + 6 + write(item.label, x, quoteStart + 6, inner, { bold: true }) + 5;
      const h = write(item.body, x + 8, top + 5, inner - 16) + 10;
      rectangle(x, top, inner, h);
      line(x, top, x, top + h, 1.7);
      return top + h;
    });
    const signalEnd = Math.max(quoteStart, ...quoteEnds) + padding;
    rectangle(left, y, width, signalEnd - y);
    line(left + half, y, left + half, signalEnd);

    y = signalEnd + 10;
    if (paginate) {
      for (const quote of report.quotes) {
        if (y + 42 > pageBottom) y = nextPage();
        y += write(quote.label, left, y, width, { bold: true }) + 5;
        y = writePaged(quote.body, left + 8, y, width - 16, {}, nextPage) + 10;
      }
      if (y + 95 > pageBottom) y = nextPage();
    }

    const codeWidth = 55.5;
    function policyHeader(top, continued = false) {
      top = section(continued ? '3. CHÍNH SÁCH ĐỀ XUẤT (TIẾP)' : '3. CHÍNH SÁCH ĐỀ XUẤT', top);
      return tableRow([
        { value: 'MÃ', bold: true, align: 'center' },
        { value: 'NỘI DUNG CHÍNH SÁCH & HƯỚNG DẪN TRIỂN KHAI', bold: true },
      ], [codeWidth, width - codeWidth], top, 23);
    }
    y = policyHeader(y);
    const entries = report.policies.length ? report.policies : [{ code: '—', description: report.emptyPolicies }];
    for (const item of entries) {
      const x = left + codeWidth + padding;
      const w = width - codeWidth - padding * 2;
      const codeOptions = { bold: true, align: 'center' };
      const paragraphs = item.name ? [
        { value: item.name, bold: true, gap: 0 },
        { value: `Hướng dẫn Quản lý trực tiếp: ${item.description}`, gap: 4 },
        ...[item.reason && `Lý do đề xuất: ${item.reason}`, item.evidence && `Dẫn chứng: ${item.evidence}`, item.verification && `HR cần xác minh: ${item.verification}`]
          .filter(Boolean).map(value => ({ value, gap: 3 })),
      ] : [{ value: item.description, gap: 0 }];
      const codeHeight = write(item.code, left + 3, y, codeWidth - 6, { ...codeOptions, measureOnly: true });
      const rowHeight = Math.max(codeHeight, paragraphs.reduce((sum, item) =>
        sum + item.gap + write(item.value, x, y, w, { bold: item.bold, measureOnly: true }), 0)) + 12;
      if (paginate && y + rowHeight > pageBottom && (rowHeight < pageBottom - 140 || y > pageBottom - 100)) {
        y = policyHeader(nextPage(), true);
      }
      let rowTop = y;
      let next = y + 6;
      write(item.code, left + 3, next, codeWidth - 6, codeOptions);
      const closeRow = end => {
        rectangle(left, rowTop, width, end - rowTop);
        line(left + codeWidth, rowTop, left + codeWidth, end);
      };
      const continueRow = () => {
        closeRow(pageBottom);
        rowTop = policyHeader(nextPage(), true);
        write(item.code, left + 3, rowTop + 6, codeWidth - 6, codeOptions);
        return rowTop + 6;
      };
      for (const part of paragraphs) {
        next += part.gap;
        next = paginate
          ? writePaged(part.value, x, next, w, { bold: part.bold }, continueRow, pageBottom - 6)
          : next + write(part.value, x, next, w, { bold: part.bold });
      }
      y = Math.max(next, rowTop + 6 + codeHeight) + 6;
      closeRow(y);
    }

    if (paginate && y + 100 > pageBottom) y = nextPage();
    const signatures = Math.max(y + 8, 704);
    line(left, signatures, left + width, signatures);
    for (const [index, [label, role]] of [
      ['CHUYÊN VIÊN NHÂN SỰ PHỤ TRÁCH', 'Bộ phận Quản lý Nhân sự'],
      ['QUẢN LÝ BỘ PHẬN XÁC NHẬN', 'Quản lý trực tiếp']
    ].entries()) {
      const x = left + half * index;
      write(label, x, signatures + 10, half, { bold: true, align: 'center' });
      write('(Ký và ghi rõ họ tên)', x, signatures + 25, half, { align: 'center' });
      if (draw) doc.dash(2, { space: 2 });
      line(x + half / 2 - 64, signatures + 73, x + half / 2 + 64, signatures + 73);
      if (draw) doc.undash();
      write(role, x, signatures + 78, half, { bold: true, align: 'center' });
    }
    return signatures + 92;
  }

  const size = [9.5, 9, 8.5].find(base => layout(base, false) <= doc.page.height - 34);
  if (size) layout(size, true);
  else layout(9.5, true, true);
  doc.end();
  return completed;
}

module.exports = { renderAnalysisPdf, reportData };
