const { z } = require('zod');
const crypto = require('node:crypto');
const Asset = require('../models/DocumentFigureAsset');
const Candidate = require('../models/QuestionCandidate');
const Question = require('../models/Question');
const { auditQuery } = require('./documentAccessService');
const { cloudinary, folder } = require('../cloudConfig');
const DAY = 86400000;
const planSchema = z.object({ version: z.literal('figure-retention-v1'), createdAt: z.string().datetime(), days: z.number().int().min(30).max(3650),
  assets: z.array(z.object({ id: z.string().regex(/^[a-f\d]{24}$/i), publicId: z.string(), updatedAt: z.string().datetime() }).strict()).max(100) }).strict();
function safeAsset(asset) {
  return /^[a-f\d]{24}$/i.test(String(asset.paperId)) && asset.publicId === `${folder}/document-figures/${asset.paperId}/${asset.publicId?.split('/').pop()}`
    && /^[a-f0-9-]{36}\.png$/.test(asset.publicId.split('/').pop()) && ['raw','image'].includes(asset.resourceType)
    && ['authenticated','private','upload'].includes(asset.deliveryType);
}
async function referenced(publicId) {
  return Boolean(await Candidate.exists({ $or: [{ 'figureAttachment.publicId': publicId }, { 'audit.before.publicId': publicId }, { 'audit.after.publicId': publicId }] })
    || await auditQuery(Question.exists({ 'figureAsset.publicId': publicId })));
}
async function planFigureRetention({ days = 90, limit = 50, now = new Date() } = {}) {
  z.number().int().min(30).max(3650).parse(days); z.number().int().min(1).max(100).parse(limit);
  const rows = await Asset.find({ state: { $ne: 'deleted' }, $or: [{ updatedAt: { $lt: new Date(now - days * DAY) } }, { state: 'deleting', updatedAt: { $lt: new Date(now - 600000) } }] }).sort({ updatedAt: 1 }).limit(limit).lean();
  const assets = [];
  for (const asset of rows) if (safeAsset(asset) && !await referenced(asset.publicId)) assets.push({ id: String(asset._id), publicId: asset.publicId, updatedAt: new Date(asset.updatedAt).toISOString() });
  return { version: 'figure-retention-v1', createdAt: now.toISOString(), days, assets };
}
async function applyFigureRetention(input, { actor, now = new Date() } = {}) {
  const plan = planSchema.parse(input); z.string().trim().min(1).max(120).parse(actor);
  if (Math.abs(now - new Date(plan.createdAt)) > DAY) throw new Error('Figure retention plan expired');
  const results = [];
  for (const item of plan.assets) {
    const asset = await Asset.findById(item.id).lean();
    if (!asset || !safeAsset(asset) || asset.publicId !== item.publicId || asset.state === 'deleted'
      || new Date(asset.updatedAt).toISOString() !== item.updatedAt || new Date(asset.updatedAt) >= new Date(now - (asset.state === 'deleting' ? 600000 : plan.days * DAY))
      || await referenced(asset.publicId)) { results.push({ id: item.id, status: 'protected_or_changed' }); continue; }
    const token = crypto.randomUUID();
    const claim = await Asset.updateOne({ _id: asset._id, updatedAt: asset.updatedAt }, { $set: { state: 'deleting', deletionToken: token } });
    if (claim.matchedCount !== 1) { results.push({ id: item.id, status: 'protected_or_changed' }); continue; }
    try {
      if (await referenced(asset.publicId)) throw new Error('Asset became referenced');
      const removed = await cloudinary.uploader.destroy(asset.publicId, { resource_type: asset.resourceType, type: asset.deliveryType, timeout: 60000 });
      if (!['ok','not found'].includes(removed?.result)) throw new Error('Deletion not confirmed');
      const recorded = await Asset.updateOne({ _id: asset._id, deletionToken: token }, { $set: { state: 'deleted', deletedAt: now, deletedBy: actor } });
      if (recorded.matchedCount !== 1) throw new Error('Deletion recording failed');
      results.push({ id: item.id, status: 'deleted' });
    } catch (_) { results.push({ id: item.id, status: 'retry_with_new_plan' }); }
  }
  return results;
}
module.exports = { planFigureRetention, applyFigureRetention, safeAsset, referenced };
