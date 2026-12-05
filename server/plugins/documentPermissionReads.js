const access = require('../services/documentAccessService');
module.exports = function documentPermissionReads(schema, { linked = false } = {}) {
  async function filter() {
    return linked ? { questionId: { $nin: await access.restrictedQuestionIds() } } : access.questionFilter(await access.permittedPaperIds());
  }
  schema.pre(['find', 'findOne', 'countDocuments', 'distinct'], async function guardReads() {
    if (this.options.documentPermissionAudit === true) { delete this.options.documentPermissionAudit; return; }
    this.setQuery({ $and: [this.getFilter(), await filter()] });
  });
  schema.pre('aggregate', async function guardAggregate() {
    if (this.options.documentPermissionAudit === true) { delete this.options.documentPermissionAudit; return; }
    const pipeline = this.pipeline();
    // Text search and geospatial/search stages must remain first in MongoDB.
    const first = pipeline[0];
    const index = first && (first.$search || first.$geoNear || first.$match?.$text) ? 1 : 0;
    pipeline.splice(index, 0, { $match: await filter() });
  });
};
