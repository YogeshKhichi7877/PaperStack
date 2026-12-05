const express = require('express');
const FeatureInterest = require('../models/FeatureInterest');
const ScannerCampaign = require('../models/ScannerCampaign');
const FEATURES = Object.freeze({
  'gate-pyq-practice': {
    key: 'gate-pyq-practice',
    name: 'GATE PYQ + Practice Mode',
  },
});

function getFeature(featureKey) {
  return FEATURES[String(featureKey || '').trim()] || null;
}

function getActorId(req) {
  return req.user?._id || req.user?.id || null;
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

module.exports = function createFeatureInterestRouter({ authenticate }) {
  if (typeof authenticate !== 'function') {
    throw new Error('featureInterestRoutes requires authenticate middleware');
  }

  const router = express.Router();

  // current user liked or not
  router.get('/status/:featureKey', authenticate, async (req, res) => {
    try {
      const feature = getFeature(req.params.featureKey);
      if (!feature) return res.status(404).json({ error: 'Feature not found' });

      const userId = getActorId(req);
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      const liked = await FeatureInterest.exists({
        featureKey: feature.key,
        userId,
      });

      return res.json({
        success: true,
        featureKey: feature.key,
        liked: Boolean(liked),
      });
    } catch (error) {
      console.error('Feature interest status failed:', error);
      return res.status(500).json({ error: 'Failed to fetch status' });
    }
  });

  // like once
  router.post('/:featureKey/like', authenticate, async (req, res) => {
    try {
      const feature = getFeature(req.params.featureKey);
      if (!feature) return res.status(404).json({ error: 'Feature not found' });

      const userId = getActorId(req);
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      const existing = await FeatureInterest.findOne({
        featureKey: feature.key,
        userId,
      }).lean();

      if (existing) {
        return res.json({
          success: true,
          liked: true,
          alreadyLiked: true,
          message: 'Interest already recorded',
        });
      }

      await FeatureInterest.create({
        featureKey: feature.key,
        featureName: feature.name,
        userId,
        usernameSnapshot: req.user?.username || '',
        emailSnapshot: req.user?.email || '',
      });

      return res.json({
        success: true,
        liked: true,
        alreadyLiked: false,
        message: 'Interest recorded successfully',
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.json({
          success: true,
          liked: true,
          alreadyLiked: true,
          message: 'Interest already recorded',
        });
      }

      console.error('Feature interest like failed:', error);
      return res.status(500).json({ error: 'Failed to record interest' });
    }
  });

  // admin summary
  router.get('/admin/summary', authenticate, requireAdmin, async (req, res) => {
    try {
      const rows = await FeatureInterest.aggregate([
        {
          $group: {
            _id: '$featureKey',
            likes: { $sum: 1 },
            latestAt: { $max: '$createdAt' },
          },
        },
      ]);

      const map = new Map(rows.map((row) => [row._id, row]));

      const summary = Object.values(FEATURES).map((feature) => ({
        featureKey: feature.key,
        featureName: feature.name,
        likes: map.get(feature.key)?.likes || 0,
        latestAt: map.get(feature.key)?.latestAt || null,
      }));

      return res.json({ success: true, summary });
    } catch (error) {
      console.error('Feature interest admin summary failed:', error);
      return res.status(500).json({ error: 'Failed to load admin summary' });
    }
  });

  // admin list of users for a feature
  router.get('/admin/:featureKey/users', authenticate, requireAdmin, async (req, res) => {
    try {
      const feature = getFeature(req.params.featureKey);
      if (!feature) return res.status(404).json({ error: 'Feature not found' });

      const users = await FeatureInterest.find({ featureKey: feature.key })
        .sort({ createdAt: -1 })
        .select('usernameSnapshot emailSnapshot createdAt')
        .lean();

      return res.json({
        success: true,
        featureKey: feature.key,
        featureName: feature.name,
        users,
      });
    } catch (error) {
      console.error('Feature interest admin users failed:', error);
      return res.status(500).json({ error: 'Failed to load interested users' });
    }
  });


router.post('/scanner/visit', authenticate, async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const sessionId = String(req.body?.sessionId || '');

    if (!userId) {
      return res.status(401).json({
        error: 'Unauthorized'
      });
    }

    if (!/^[a-f0-9-]{36}$/i.test(sessionId)) {
      return res.status(400).json({
        error: 'Invalid session ID'
      });
    }

    const filter = {
      _id: String(userId)
    };

    // Atomic update: do not count the same session twice
    // and never count more than seven sessions.
    const update = [
      {
        $set: {
          sessions: {
            $let: {
              vars: {
                previous: {
                  $ifNull: ['$sessions', []]
                }
              },
              in: {
                $cond: [
                  {
                    $or: [
                      {
                        $in: [
                          sessionId,
                          '$$previous'
                        ]
                      },
                      {
                        $gte: [
                          { $size: '$$previous' },
                          7
                        ]
                      }
                    ]
                  },

                  '$$previous',

                  {
                    $concatArrays: [
                      '$$previous',
                      [sessionId]
                    ]
                  }
                ]
              }
            }
          }
        }
      }
    ];

    let record;

    try {
  record = await ScannerCampaign.findOneAndUpdate(
    filter,
    update,
    {
      returnDocument: 'after',
      upsert: true,
      setDefaultsOnInsert: false,
      updatePipeline: true
    }
  ).lean();

} catch (error) {
  if (error.code !== 11000) throw error;

  record = await ScannerCampaign.findOneAndUpdate(
    filter,
    update,
    {
      returnDocument: 'after',
      updatePipeline: true
    }
  ).lean();
}

    const visit =
      (record?.sessions || []).indexOf(sessionId) + 1;

    const show =
      visit > 0 &&
      visit <= 7 &&
      visit % 2 === 1;

    return res.json({
      success: true,
      visit,
      show,
      appearance: show
        ? Math.ceil(visit / 2)
        : null
    });

  } catch (error) {
    console.error(
      'Scanner campaign visit failed:',
      error.message
    );

    return res.status(500).json({
      error: 'Unable to register visit'
    });
  }
});


  return router;
};