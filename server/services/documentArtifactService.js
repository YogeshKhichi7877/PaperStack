const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { cloudinary, folder } = require('../cloudConfig');

async function storeDocumentArtifacts({ directory, files, documentId, runId, record }) {
  if (!/^[a-f\d]{24}$/i.test(documentId) || !/^[a-f\d]{24}$/i.test(runId) || typeof record !== 'function') throw new Error('Invalid artifact owner');
  const root = await fs.realpath(directory);
  if (!Array.isArray(files) || files.length > 301 || new Set(files).size !== files.length) throw new Error('Invalid artifact list');
  const references = [];
  let total = 0;
  for (const name of files) {
    if (!/^(?:normalized|page-\d{3})\.json$/.test(name)) throw new Error('Invalid artifact name');
    const file = path.join(root, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 25 * 1024 * 1024 || (total += stat.size) > 125 * 1024 * 1024) throw new Error('Invalid artifact size or file');
    const sha256 = crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
    const publicId = `${folder}/document-artifacts/${documentId}/${runId}/${name}`;
    let cleanupType = 'authenticated';
    try {
      const uploaded = await cloudinary.uploader.upload(file, { resource_type: 'raw', type: 'authenticated',
        public_id: publicId, overwrite: false, unique_filename: false, use_filename: false, timeout: 60000 });
      if (uploaded.public_id === publicId && ['authenticated', 'private', 'upload'].includes(uploaded.type)) cleanupType = uploaded.type;
      if (uploaded.type !== 'authenticated' || uploaded.resource_type !== 'raw' || uploaded.public_id !== publicId) throw new Error('Artifact privacy verification failed');
      const reference = { name, publicId, resourceType: 'raw', deliveryType: 'authenticated', bytes: stat.size, sha256 };
      // Persist each reference before the parser deletes its temporary files.
      await record(reference);
      references.push(reference);
    } catch (error) {
      // Only this run's newly allocated identifier is eligible for cleanup.
      // Never delete the source PDF or artifacts from another run.
      await cloudinary.uploader.destroy(publicId, { resource_type: 'raw', type: cleanupType }).catch(() => {});
      throw error;
    }
  }
  return references;
}
module.exports = { storeDocumentArtifacts };
