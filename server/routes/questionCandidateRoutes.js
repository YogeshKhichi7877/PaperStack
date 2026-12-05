const express = require('express');
const Candidate = require('../models/QuestionCandidate');
const Run = require('../models/ExtractionRun');
const service = require('../services/questionCandidateService');
const Paper = require('../models/Paper');
const { permissionsSchema, requireDocumentPermission } = require('../services/documentPermissions');
module.exports = function createQuestionCandidateRoutes({ authenticateAdmin }) {
  const router = express.Router();
  router.use(authenticateAdmin);
  router.param('id', (req, res, next, id) => /^[a-f\d]{24}$/i.test(id) ? next() : res.status(400).json({ error: 'Invalid identifier' }));
  const handle = action => async (req, res) => {
    try { await action(req, res); }
    catch (error) { const status = error.name === 'ZodError' ? 400 : error.statusCode || 500;
      res.status(status).json({ ...(error.code === 'QUESTION_ALREADY_EXISTS' ? { code: error.code, existingQuestion: error.existingQuestion } : {}), error: status < 500 ? (error.name === 'ZodError' ? 'Check question fields and page ranges.' : error.message) : 'Candidate operation failed.' }); }
  };
  const actor = req => String(req.admin._id || req.admin.username || req.admin.role);
  router.get('/paper/:id/order', handle(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(await require('../services/questionOrderService').getQuestionOrder(req.params.id));
  }));
  router.put('/paper/:id/order', handle(async (req, res) => res.json(await require('../services/questionOrderService').saveQuestionOrder(req.params.id, req.body, actor(req)))));
  router.get('/paper/:id/permission-impact', handle(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(await require('../services/documentPermissionImpactService').permissionImpact(req.params.id));
  }));
  router.post('/paper/:id/cancel', handle(async (req, res) => res.json(await require('../services/documentCancellationService')
    .cancelDocument(req.params.id, req.body?.jobId, actor(req)))));
  router.get('/paper/:id/source', handle(async (req, res) => {
    const paper = await Paper.findById(req.params.id).select('+documentPermissions').lean();
    if (!paper) return res.status(404).json({ error: 'Paper not found' });
    requireDocumentPermission(paper, 'allowOriginalDisplay');
    const buffer = await require('../services/questionExtractionService').downloadPaperBuffer(paper);
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') return res.status(422).json({ error: 'Source is not a valid PDF.' });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="source-paper.pdf"',
      'X-Source-Sha256': require('node:crypto').createHash('sha256').update(buffer).digest('hex'),
      'Access-Control-Expose-Headers': 'X-Source-Sha256',
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(buffer);
  }));
  router.get('/paper/:id', handle(async (req, res) => {
    const paper = await Paper.findById(req.params.id).select('_id +documentPermissions').lean();
    if (!paper) return res.status(404).json({ error: 'Paper not found' });
    res.json({
      permissions: paper.documentPermissions || null,
      candidates: (await Candidate.find({ paperId: req.params.id }).sort({ createdAt: 1, _id: 1 }).lean()).map(candidate => ({
        ...candidate, figureApprovalCurrent: require('../services/candidateFigureApprovalService').hasCurrentFigureApproval(candidate),
      })),
      runs: await Run.find({ paperId: req.params.id }).sort({ createdAt: -1 }).limit(20).lean(),
    });
  }));
  router.post('/paper/:id/manual', handle(async (req, res) => res.status(201).json({ candidates: await service.saveManual(req.params.id, req.body, actor(req)) })));
  router.post('/paper/:id/merge', handle(async (req, res) => res.json({ candidate: await require('../services/candidateMergeService').mergeCandidates(req.params.id, req.body, actor(req)) })));
  router.put('/paper/:id/permissions', handle(async (req, res) => {
    const input = permissionsSchema.parse(req.body);
    const grants = Object.fromEntries(Object.entries({ ...input, permissionGrantedAt: new Date(), recordedBy: actor(req) }).map(([key,value]) => [`documentPermissions.${key}`, value]));
    const paper = await Paper.findOneAndUpdate({ _id: req.params.id }, { $set: grants, $push: { documentPermissionAudit: { actor: actor(req), at: new Date(), grants: input } } }, { new: true, runValidators: true }).select('_id +documentPermissions').lean();
    if (!paper) return res.status(404).json({ error: 'Paper not found' });
    res.json({ paper });
  }));
  router.post('/:id/review', handle(async (req, res) => res.json({ candidate: await service.reviewCandidate(req.params.id, req.body.revision, req.body.action, actor(req)) })));
  router.post('/:id/figure-review', handle(async (req, res) => res.json({ candidate: await service.reviewFigure(req.params.id, req.body, actor(req)) })));
  router.post('/:id/figure-region', handle(async (req, res) => res.json({ candidate: await require('../services/candidateFigureRegionService').saveFigureRegion(req.params.id, req.body, actor(req)) })));
  router.post('/:id/figure-attachment', handle(async (req, res) => res.json({ candidate: await require('../services/candidateFigureAttachmentService').createFigureAttachment(req.params.id, req.body, actor(req)) })));
  router.post('/:id/figure-image-approval', handle(async (req, res) => res.json({ candidate: await require('../services/candidateFigureApprovalService').approveStoredFigure(req.params.id, req.body, actor(req)) })));
  router.get('/:id/figure-attachment', handle(async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    const png = await require('../services/candidateFigureReadService').readFigureAttachment(req.params.id, req.query.revision);
    res.set({ 'Content-Type': 'image/png', 'Content-Disposition': 'inline; filename="figure.png"' });
    res.send(png);
  }));
  router.post('/:id/split', handle(async (req, res) => res.json({ candidates: await require('../services/candidateSplitService').splitCandidate(req.params.id, req.body, actor(req)) })));
  router.patch('/:id', handle(async (req, res) => res.json({ candidate: await service.editCandidate(req.params.id, req.body, actor(req)) })));
  return router;
};
