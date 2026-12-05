const mongoose = require('mongoose');

const scannerCampaignSchema = new mongoose.Schema({
  _id: {
    type: String,
    required: true
  },

  sessions: {
    type: [String],
    default: []
  }
}, {
  versionKey: false
});

module.exports = mongoose.model(
  'ScannerCampaign',
  scannerCampaignSchema
);