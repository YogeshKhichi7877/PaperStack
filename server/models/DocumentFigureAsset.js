const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  publicId: { type: String, required: true, unique: true },
  paperId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  candidateId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  state: { type: String, enum: ['reserved', 'uploaded', 'attached', 'deleting', 'deleted'], default: 'reserved', index: true },
  resourceType: { type: String, default: 'raw' }, deliveryType: { type: String, default: 'authenticated' },
  sha256: String, bytes: Number, deletionToken: String, deletedAt: Date, deletedBy: String,
}, { timestamps: true });
module.exports = mongoose.model('DocumentFigureAsset', schema);
