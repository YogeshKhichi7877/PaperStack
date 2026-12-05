const {OFFICIAL_BRANCHES}=require('../utils/branches');
function metadataReady(paper) {
 const m=paper.processing?.metadata || {};
 return Boolean(String(paper.subject || '').trim() && Number.isInteger(paper.semester) && paper.semester>=1 && paper.semester<=8 && Number.isInteger(paper.year) && paper.year>=2000 && paper.year<=2100 && ['Mid-Sem','End-Sem'].includes(paper.examType) && OFFICIAL_BRANCHES.includes(paper.branch) && !['missing','conflicts','uncertain'].some(key=>m[key]?.length));
}
module.exports={metadataReady};
