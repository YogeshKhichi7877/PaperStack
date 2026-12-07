
import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { authHeader } from './authHeaders';
import { getScannerOcrSource } from './scannerOcrSource';


const REQUIRED_FIELDS = [
  'subjectName',
  'branch',
  'semester',
  'year',
  'examType'
];

async function withOcrTimeout(task, timeoutMs = 300000) {
  let timer;

  try {
    return await Promise.race([
      task(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Browser OCR timed out.'));
        }, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Send PDF and optional OCR text to the existing API.

async function requestAnalysis(
  file,
  {
    browserOcrText = '',
    deferLocalOcr = false
  } = {}
) {

  const data = new FormData();

  data.append('file', file);

  if (deferLocalOcr) {
    data.append('deferLocalOcr', 'true');
  }

  if (browserOcrText) {
    data.append(
      'browserOcrText',
      browserOcrText.slice(0, 24000)
    );
  }


  const response = await axios.post(
    `${API_URL}/api/contributions/analyze`,

    data,

    {
      headers: authHeader(),
      timeout: 120000
    }
  );


  const analysis = response.data?.analysis;

  if (!analysis) {
    throw new Error('Paper analysis returned no result.');
  }

  return analysis;
}


// Determine whether full-page OCR is necessary.

function needsMoreMetadata(analysis) {

  if (!analysis?.metadata) {
    return true;
  }

  if (
    REQUIRED_FIELDS.some(
      field => !analysis.metadata[field]
    )
  ) {
    return true;
  }

  if (
    Number(analysis.confidence?.overall || 0) < 80
  ) {
    return true;
  }

  return REQUIRED_FIELDS.some(

    field =>
      Number(
        analysis.confidence?.fields?.[field] || 0
      ) < 70
  );
}


// Prefer more complete metadata and higher confidence.

function analysisScore(analysis) {

  const completed = REQUIRED_FIELDS.filter(
    field => Boolean(analysis?.metadata?.[field])
  ).length;

  return (
    completed * 100 +
    Number(analysis?.confidence?.overall || 0)
  );
}


// Main Smart Upload analysis.

export async function analyzeContributionPdf(file) {

  const browserEnabled =
    process.env.REACT_APP_BROWSER_OCR_ENABLED === 'true';


  // Feature flag allows rollback to the old pipeline.
  if (!browserEnabled) {
    return requestAnalysis(file);
  }


  // STEP 1: Try native PDF extraction first.

  // Only PDFs produced by the scanner in this session can use this path.
  // Ordinary uploaded PDFs keep the native-first behavior unchanged.
  let scanHeader = null;
  const scannerImage = getScannerOcrSource(file);
  if (scannerImage) {
    try {
      const { extractScannerHeader } = await import('./browserOcrService');
      scanHeader = await withOcrTimeout(() => extractScannerHeader(scannerImage));
      if (scanHeader) console.log('[PaperStack OCR] Direct scan header:', scanHeader.timings);
    } catch (error) {
      console.warn('[PaperStack OCR] Direct scan fallback:', error.message);
    }
  }
  let bestAnalysis = await requestAnalysis(file, {
    deferLocalOcr: true,
    browserOcrText: scanHeader?.text || ''
  });


  // Digital PDFs do not need OCR.
  if (!bestAnalysis.extraction?.browserOcrRequired &&
      (!scanHeader || bestAnalysis.extraction?.method !== 'browser_ocr' || !needsMoreMetadata(bestAnalysis))) {

    console.log(
      scanHeader ? '[PaperStack OCR] Scan analysis completed.' : '[PaperStack OCR] Native analysis completed.'
    );

    return bestAnalysis;
  }


  try {

    // STEP 2: Load the browser OCR engine only when needed.

    const { extractBrowserMetadata } =
      await import('./browserOcrService');


    const onProgress = message => {

      console.log(
        '[PaperStack OCR]',
        message
      );
    };


    // STEP 3: Fast 45% header recognition.

    const reuseScanHeader = Boolean(scanHeader && !bestAnalysis.extraction?.browserOcrRequired);
    const headerResult = reuseScanHeader ? scanHeader : await withOcrTimeout(
      () => extractBrowserMetadata(file, { mode: 'header', onProgress })
    );

    if (!headerResult.text?.trim()) {
      throw new Error('No readable OCR text found.');
    }


    // STEP 4: Send recognized text to existing rules.

    const headerAnalysis = reuseScanHeader ? bestAnalysis : await requestAnalysis(file, {
      browserOcrText: headerResult.text,
      deferLocalOcr: true
    });


    if (
      analysisScore(headerAnalysis) >=
      analysisScore(bestAnalysis)
    ) {
      bestAnalysis = headerAnalysis;
    }


    console.log('[PaperStack OCR] Header analysis:', {

      method: headerAnalysis.extraction?.method,

      confidence: headerAnalysis.confidence?.overall,

      timings: headerResult.timings
    });


    // STEP 5: Full-page fallback for missing metadata.

    if (
      headerResult.mode === 'header' &&
      needsMoreMetadata(headerAnalysis)
    ) {

      onProgress(
        'Checking complete page for missing details...'
      );


    const fullResult = await withOcrTimeout(
  () => extractBrowserMetadata(file, {
    mode: 'full',
    onProgress
  })
);


      if (fullResult.text?.trim()) {

        const fullAnalysis =
          await requestAnalysis(file, {

            browserOcrText: fullResult.text,

            deferLocalOcr: true
          });


        if (
          analysisScore(fullAnalysis) >
          analysisScore(bestAnalysis)
        ) {
          bestAnalysis = fullAnalysis;
        }

        console.log(
          '[PaperStack OCR] Full-page analysis completed.'
        );
      }
    }


    // STEP 6: Return the best analysis.

    if (bestAnalysis.extraction?.browserOcrRequired) {

      return {

        ...bestAnalysis,

        status: 'review',

        warnings: Array.from(new Set([

          ...(bestAnalysis.warnings || []),

          'Automatic OCR was incomplete. Please review and enter missing details.'
        ]))
      };
    }

    return bestAnalysis;


  } catch (error) {

    console.warn(
      '[PaperStack OCR] Browser OCR unavailable:',
      error.message
    );


    // Never block student contributions because OCR failed.

    return {

      ...bestAnalysis,

      status: 'review',

      warnings: Array.from(new Set([

        ...(bestAnalysis.warnings || []),

        'Automatic OCR could not finish. You can still enter the paper details manually.'
      ]))
    };
  }
}
