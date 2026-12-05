const crypto = require('node:crypto');
const axios = require('axios');
const { cloudinary, folder } = require('../cloudConfig');
const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });
async function downloadVerifiedFigure(image, paperId) {
  const prefix = `${folder}/document-figures/${paperId}/`;
  if (!image || image.resourceType !== 'raw' || image.deliveryType !== 'authenticated' || !image.publicId?.startsWith(prefix)
    || !/^[a-f0-9-]{36}\.png$/.test(image.publicId.slice(prefix.length)) || !/^[a-f0-9]{64}$/.test(image.sha256 || '')
    || !Number.isInteger(image.bytes) || image.bytes < 24 || image.bytes > 10 * 1024 * 1024
    || ![image.width, image.height].every(n => Number.isInteger(n) && n > 0 && n <= 1600)) throw fail('Invalid stored figure reference.');
  const url = cloudinary.url(image.publicId, { secure: true, sign_url: true, type: 'authenticated', resource_type: 'raw' });
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' || parsed.username || parsed.password || parsed.port) throw fail('Unsupported private image delivery configuration.', 503);
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: 10 * 1024 * 1024, maxRedirects: 0 });
      break;
    } catch (error) {
      const status = error.response?.status;
      const transient = [408, 429, 500, 502, 503, 504].includes(status)
        || (!status && ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(error.code));
      // Never log the signed URL, response body, credentials or uploaded content.
      console.warn('Private figure download failed', { paperId: String(paperId), attempt: attempt + 1, status, code: error.code });
      if (!transient || attempt === 2) throw fail('Stored figure is unavailable. Retry shortly.', 502);
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  const png = Buffer.from(response.data);
  if (png.length !== image.bytes || crypto.createHash('sha256').update(png).digest('hex') !== image.sha256
    || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    || png.readUInt32BE(16) !== image.width || png.readUInt32BE(20) !== image.height) throw fail('Stored figure integrity check failed.', 502);
  return png;
}
module.exports = { downloadVerifiedFigure };
