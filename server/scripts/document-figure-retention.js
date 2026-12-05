const path = require('node:path');
const fs = require('node:fs/promises');
async function main(args = process.argv.slice(2)) {
  const { parseArgs } = require('node:util');
  const { values } = parseArgs({ args, options: { apply: { type: 'boolean', default: false }, plan: { type: 'string' },
    output: { type: 'string' }, actor: { type: 'string' }, days: { type: 'string', default: '90' }, limit: { type: 'string', default: '50' } } });
  if (values.apply && (!values.plan || !values.actor || values.output)) throw new Error('Apply requires --plan and --actor, without --output');
  if (!values.apply && values.plan) throw new Error('--plan requires --apply');
  require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
  const mongoose = require('mongoose');
  const { connectDatabase } = require('../services/databaseConnection');
  const { planFigureRetention: planRetention, applyFigureRetention: applyRetention } = require('../services/figureRetentionService');
  try {
    await connectDatabase(mongoose, process.env.MONGODB_URI, process.env.MONGODB_URI_STANDARD, {
      serverSelectionTimeoutMS: 10000, autoIndex: false, autoCreate: false,
    });
    let result;
    if (values.apply) {
      if ((await fs.stat(values.plan)).size > 2 * 1024 * 1024) throw new Error('Plan too large');
      result = await applyRetention(JSON.parse(await fs.readFile(values.plan, 'utf8')), { actor: values.actor });
    } else result = await planRetention({ days: Number(values.days), limit: Number(values.limit) });
    const json = JSON.stringify(result, null, 2);
    if (values.output) await fs.writeFile(values.output, json, { flag: 'wx' });
    else console.log(json);
    if (values.apply && result.some(item => item.status === 'retry_with_new_plan')) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
if (require.main === module) main().catch(() => { console.error('Figure retention failed. Check arguments, plan and service configuration.'); process.exitCode = 1; });
module.exports = { main };
