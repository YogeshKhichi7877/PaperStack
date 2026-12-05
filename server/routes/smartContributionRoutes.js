
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const {
  analyzeContributionFile
} = require('../services/smartContributionService');

const {
  getFreeAiStatus
} = require('../services/freeAiMetadataService');


const upload = multer({

  storage: multer.memoryStorage(),

  limits: {
    fileSize: 30 * 1024 * 1024,
    files: 1,
    fields: 2,
    fieldSize: 96 * 1024
  },

  fileFilter: (req, file, cb) => {

    const isPdf =
      file.mimetype === 'application/pdf' ||
      /\.pdf$/i.test(file.originalname || '');

    if (!isPdf) {
      return cb(
        new Error('Only PDF files can be analyzed')
      );
    }

    cb(null, true);
  }
});


const analyzeLimiter = rateLimit({

  windowMs: 10 * 60 * 1000,

  max: 12,

  standardHeaders: true,

  legacyHeaders: false,

  message: {
    error:
      'Too many paper analyses. Please wait a few minutes and try again.'
  }
});


module.exports = function createSmartContributionRouter({
  authenticate
}) {

  if (typeof authenticate !== 'function') {
    throw new Error(
      'Smart Contribution router requires authenticate middleware'
    );
  }

  const router = express.Router();


  router.get('/analyze/status', authenticate, (req, res) => {

    res.json({
      ruleEngine: true,
      browserOcrSupported: true,
      ai: getFreeAiStatus()
    });
  });


  router.post(
    '/analyze',

    authenticate,

    analyzeLimiter,

    (req, res, next) => {

      upload.single('file')(req, res, (error) => {

        if (error) {
          return res.status(400).json({
            error: error.message
          });
        }

        next();
      });
    },

    async (req, res) => {

      try {

        if (!req.file) {
          return res.status(400).json({
            error: 'Paper PDF is required'
          });
        }

        // Check the actual PDF signature.
        if (
          !Buffer.isBuffer(req.file.buffer) ||
          !req.file.buffer
            .subarray(0, 5)
            .equals(Buffer.from('%PDF-'))
        ) {
          return res.status(400).json({
            error: 'Invalid PDF file'
          });
        }


        const browserOcrText =
          req.body?.browserOcrText ?? '';

        const deferValue =
          req.body?.deferLocalOcr ?? 'false';


        // Validate all browser-supplied OCR data.
        if (
          typeof browserOcrText !== 'string' ||
          browserOcrText.length > 24000
        ) {
          return res.status(400).json({
            error: 'Invalid browser OCR text'
          });
        }

        if (!['true', 'false'].includes(deferValue)) {
          return res.status(400).json({
            error: 'Invalid OCR configuration'
          });
        }


        const analysis =
          await analyzeContributionFile(req.file, {

            browserOcrText,

            deferLocalOcr: deferValue === 'true',

            // Preserve existing external AI restrictions.
            allowExternalAi: false
          });


        return res.json({
          success: true,
          analysis
        });


      } catch (error) {

        console.error(
          'Smart contribution analysis failed:',
          error.message
        );

        return res.status(500).json({

          success: false,

          error:
            'Paper analysis failed. You can still fill the contribution form manually.'
        });
      }
    }
  );

  return router;
};
