const { renderAnalysisPdf } = require('../helpers/ai-report.pdf');

class AiReportService {
  constructor(repository) { this.repository = repository; }

  async export(actorId, resultId) {
    const result = await this.repository.report(actorId, resultId);
    const buffer = await renderAnalysisPdf(result);
    // Recheck access after rendering; this endpoint never calls a model or writes data.
    await this.repository.assertHr(actorId);
    return { buffer, filename: `ERIS-analysis-${resultId}.pdf` };
  }
}

module.exports = { AiReportService };
