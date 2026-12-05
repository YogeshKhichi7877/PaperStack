// Dry run by default. Explicit URI; never loads the application's production .env.
const mongoose = require('mongoose');
const fs = require('node:fs');
const Paper = require('../models/Paper');
const { establishPermissions } = require('../services/automaticDocumentPermissions');
async function migrate({uri, apply=false, evidence={}}) {
 if (!uri) throw new Error('Provide an explicit PAPER_PERMISSION_MIGRATION_URI');
 await mongoose.connect(uri);
 const report=[];
 try {
  for await (const paper of Paper.find({reviewStatus:'approved'}).select('+documentPermissions +documentPermissionAudit').cursor()) {
   const original=paper.toObject();
   const supplied=evidence[String(paper._id)];
   if (!paper.documentAuthorization && supplied) paper.documentAuthorization=supplied;
   const plan=establishPermissions(paper,'permission-migration-v1');
   report.push({id:String(paper._id),title:paper.title,reason:plan.reason || null,grants:plan.grants || {}});
   if(apply && !plan.reason && Object.keys(plan.grants).length) {
    // Compare the original permission state; do not overwrite concurrent admin decisions.
    const result=await Paper.updateOne({_id:paper._id,__v:paper.__v,reviewStatus:original.reviewStatus,documentAuthorization:original.documentAuthorization || {$exists:false},documentPermissions:original.documentPermissions || {$exists:false},documentPermissionAudit:original.documentPermissionAudit || {$exists:false}},{$set:{documentPermissions:paper.documentPermissions,documentPermissionAudit:paper.documentPermissionAudit,documentAuthorization:paper.documentAuthorization},$inc:{__v:1}});
    if(!result.modifiedCount) report[report.length-1].reason='Concurrent change; rerun';
   }
  }
  return report;
 } finally {await mongoose.disconnect();}
}
if(require.main===module) migrate({uri:process.env.PAPER_PERMISSION_MIGRATION_URI,apply:process.argv.includes('--apply'),evidence:process.env.PAPER_PERMISSION_EVIDENCE_FILE?JSON.parse(fs.readFileSync(process.env.PAPER_PERMISSION_EVIDENCE_FILE,'utf8')):{}}).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={migrate};
