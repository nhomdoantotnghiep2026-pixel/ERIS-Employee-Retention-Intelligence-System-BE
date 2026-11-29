const { renderAnalysisPdf } = require('../helpers/ai-report.pdf');

class AiReportService {
  constructor(repository) { this.repository = repository; }

  async export(actorId, resultId) {
    const result = await this.repository.report(actorId, resultId);
    const buffer = await renderAnalysisPdf(result);
    // Recheck access after rendering; this endpoint never calls a model or writes data.
    await this.repository.assertHr(actorId);
    const code = String(result.preview?.employee?.employeeCode || result.reportEmployee?.employeeCode || '').replace(/[^A-Za-z0-9_-]/g, '');
    return { buffer, filename: code ? `ERIS-${code}.pdf` : `ERIS-analysis-${resultId}.pdf` };
  }
}

module.exports = { AiReportService };
