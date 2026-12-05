const crypto = require('node:crypto');
const { z } = require('zod');
const Run = require('../models/ExtractionRun');
const Paper = require('../models/Paper');
const Candidate = require('../models/QuestionCandidate');
const Question = require('../models/Question');
const { cloudinary, folder } = require('../cloudConfig');
const VERSION = 'document-artifact-retention-v1';
const { auditQuery } = require('./documentAccessService');
const DAY = 86400000;
const id = z.string().regex(/^[a-f\d]{24}$/i);
const planSchema = z.object({ version: z.literal(VERSION), createdAt: z.string().datetime(),
  days: z.number().int().min(30).max(3650), runs: z.array(z.object({ runId: id, fingerprint: z.string().regex(/^[a-f\d]{64}$/),
    assets: z.array(z.string()).max(301) }).strict()).max(100) }).strict();
function safeArtifacts(run) {
  const paperId = String(run.paperId), runId = String(run._id);
  if (!id.safeParse(paperId).success || !id.safeParse(runId).success) return null;
  const artifacts = run.artifacts || [];
  if (artifacts.length > 301) return null;
  const seen = new Set();
  for (const asset of artifacts) {
    if (!/^(normalized|page-\d{3})\.json$/.test(asset.name) || asset.resourceType !== 'raw' || asset.deliveryType !== 'authenticated' ||
      asset.publicId !== `${folder}/document-artifacts/${paperId}/${runId}/${asset.name}` || seen.has(asset.publicId)) return null;
    seen.add(asset.publicId);
  }
  return artifacts.filter(asset => !asset.deletedAt);
}
function descriptor(run) {
  const assets = safeArtifacts(run);
  if (!assets?.length) return null;
  const manifest = { runId: String(run._id), paperId: String(run.paperId), completedAt: new Date(run.completedAt).toISOString(),
    assets: assets.map(({ publicId, sha256, bytes }) => ({ publicId, sha256, bytes })) };
  return { runId: manifest.runId, fingerprint: crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex'), assets: assets.map(asset => asset.publicId) };
}
async function eligible(run, cutoff) {
  if (!run || run.pipelineVersion !== 'document-intelligence-v1' || run.status !== 'failed' || !run.completedAt ||
    !Number.isFinite(new Date(run.completedAt).getTime()) || new Date(run.completedAt) >= cutoff || !safeArtifacts(run)?.length) return false;
  // Preserve evidence for every candidate, including rejected candidates, and
  // for every published question. Never infer that deleted papers mean consent.
  if (await Candidate.exists({ runId: run._id }) || await auditQuery(Question.exists({ extractionRunId: run._id }))) return false;
  const paper = await Paper.findById(run.paperId).select('processing questionExtractionStatus').lean();
  if (!paper || (['queued', 'processing'].includes(paper.questionExtractionStatus) ||
    [String(run._id), String(run.parentRunId || '')].includes(paper.processing?.jobId) ||
    String(paper.processing?.result?.extractionRunId || '') === String(run._id))) return false;
  return true;
}
async function planRetention({ days = 90, limit = 50, now = new Date() } = {}) {
  z.number().int().min(30).max(3650).parse(days); z.number().int().min(1).max(100).parse(limit);
  const cutoff = new Date(now.getTime() - days * DAY);
  const candidates = await Run.find({ pipelineVersion: 'document-intelligence-v1', status: 'failed', completedAt: { $lt: cutoff }, 'artifacts.0': { $exists: true } })
    .sort({ completedAt: 1 }).limit(limit).lean();
  const runs = [];
  for (const run of candidates) if (await eligible(run, cutoff)) runs.push(descriptor(run));
  return { version: VERSION, createdAt: now.toISOString(), days, runs };
}
async function applyRetention(input, { actor, now = new Date() } = {}) {
  const plan = planSchema.parse(input);
  if (typeof actor !== 'string' || !actor.trim() || actor.length > 120) throw new Error('Retention actor is required');
  if (Math.abs(now - new Date(plan.createdAt)) > DAY) throw new Error('Retention plan expired; generate a new dry run');
  const cutoff = new Date(now.getTime() - plan.days * DAY), results = [];
  for (const item of plan.runs) {
    const run = await Run.findById(item.runId).lean();
    if (!await eligible(run, cutoff) || JSON.stringify(descriptor(run)) !== JSON.stringify(item)) {
      results.push({ runId: item.runId, status: 'skipped_changed_or_protected' }); continue;
    }
    const token = crypto.randomUUID();
    const claimed = await Run.updateOne({ _id: run._id, status: 'failed', $or: [
      { 'retention.leaseUntil': { $exists: false } }, { 'retention.leaseUntil': null }, { 'retention.leaseUntil': { $lt: new Date() } },
    ] }, { $set: { retention: { token, leaseUntil: new Date(Date.now() + 300000), state: 'running', actor } } });
    if (claimed.matchedCount !== 1) { results.push({ runId: item.runId, status: 'skipped_locked' }); continue; }
    const filter = { _id: run._id, 'retention.token': token };
    try {
      for (const asset of safeArtifacts(run)) {
        const latest = await Run.findById(run._id).lean();
        if (!await eligible(latest, cutoff) || latest.retention?.token !== token) throw new Error('Retention eligibility changed');
        const currentAsset = safeArtifacts(latest)?.find(item => item.publicId === asset.publicId);
        if (!currentAsset || currentAsset.sha256 !== asset.sha256 || currentAsset.bytes !== asset.bytes) throw new Error('Artifact manifest changed');
        const renewed = await Run.updateOne(filter, { $set: { 'retention.leaseUntil': new Date(Date.now() + 300000) } });
        if (renewed.matchedCount !== 1) throw new Error('Retention lock lost');
        const removed = await cloudinary.uploader.destroy(asset.publicId, { resource_type: 'raw', type: 'authenticated', timeout: 60000 });
        if (!['ok', 'not found'].includes(removed?.result)) throw new Error('Storage deletion was not confirmed');
        const recorded = await Run.updateOne({ ...filter, 'artifacts.publicId': asset.publicId }, { $set: { 'artifacts.$.deletedAt': new Date() } });
        if (recorded.matchedCount !== 1) throw new Error('Retention recording failed');
      }
      await Run.updateOne(filter, { $set: { 'retention.state': 'complete', 'retention.completedAt': new Date(), 'retention.leaseUntil': null } });
      results.push({ runId: item.runId, status: 'complete' });
    } catch {
      await Run.updateOne(filter, { $set: { 'retention.state': 'failed', 'retention.leaseUntil': null } }).catch(() => {});
      results.push({ runId: item.runId, status: 'failed_generate_new_plan' });
    }
  }
  return results;
}
module.exports = { planRetention, applyRetention, safeArtifacts };
