const mongoose = require('mongoose');

const featureInterestSchema = new mongoose.Schema(
  {
    featureKey: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    featureName: {
      type: String,
      required: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
      ref: 'User',
    },
    usernameSnapshot: {
      type: String,
      default: '',
      trim: true,
    },
    emailSnapshot: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true }
);

featureInterestSchema.index({ featureKey: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('FeatureInterest', featureInterestSchema);