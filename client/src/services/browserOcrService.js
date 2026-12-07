
// PaperStack Browser Metadata OCR
// PP-OCRv6 + WebGPU / WASM
// No server-side Python or Docker required.

const CONFIG = Object.freeze({
    MAX_FILE_SIZE: 30 * 1024 * 1024,
    MAX_PAGES: 100,
    MAX_IMAGE_SIDE: 1800,
    MAX_PAGE_DIMENSION: 20000,
    HEADER_RATIO: 0.45,
    MAX_TEXT_PER_PAGE: 12000,
    MAX_TOTAL_TEXT: 24000
});

let ocrEngine = null;
let activeJob = false;
let engineInitialization = null;


// Release canvas memory

function releaseCanvas(canvas) {
    if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
    }
}


// Initialize OCR only when needed

function initializeOCR(onProgress = () => {}) {
    if (ocrEngine) return Promise.resolve(ocrEngine);
    if (!engineInitialization) {
        engineInitialization = createOCREngine(onProgress).finally(() => {
            engineInitialization = null;
        });
    }
    return engineInitialization;
}

// Called only for a locally generated scan during review.
export function prewarmBrowserOCR() {
    return initializeOCR().then(() => undefined);
}

async function createOCREngine(onProgress) {

    if (ocrEngine) {
        return ocrEngine;
    }

    onProgress("Initializing OCR models...");

    const { PaddleOCR } = await import(
        "@paddleocr/paddleocr-js"
    );

    ocrEngine = await PaddleOCR.create({

        lang: "en",

        ocrVersion: "PP-OCRv6",

        worker: true,

        textDetectionBatchSize: 1,

        textRecognitionBatchSize: 1,

        ortOptions: {
   backend: "auto",

    wasmPaths: new URL(
        `${process.env.PUBLIC_URL || ""}/ocr/ort-1.24.3/`,
        window.location.origin
    ).href,

    numThreads: 1,

    simd: true
        }
    });

    return ocrEngine;
}


// Validate PDF before processing

async function validatePDF(file) {

    if (!file || typeof file.arrayBuffer !== "function") {
        throw new Error("A valid PDF file is required.");
    }

    if (file.size === 0) {
        throw new Error("The selected PDF is empty.");
    }

    if (file.size > CONFIG.MAX_FILE_SIZE) {
        throw new Error("PDF exceeds the 30 MB limit.");
    }

    const signature = new TextDecoder().decode(
        await file.slice(0, 5).arrayBuffer()
    );

    if (signature !== "%PDF-") {
        throw new Error("Invalid PDF signature.");
    }
}


// Open PDF using the existing PDF.js library

async function openPDF(file) {

    const pdfjs = await import("pdfjs-dist");

    pdfjs.GlobalWorkerOptions.workerSrc =
        `${process.env.PUBLIC_URL || ""}/ocr/pdf.worker.min.mjs`;

    const data = new Uint8Array(
        await file.arrayBuffer()
    );

    const task = pdfjs.getDocument({

        data,

        isEvalSupported: false,

        enableXfa: false
    });

    try {

        const pdf = await task.promise;

        if (
            pdf.numPages < 1 ||
            pdf.numPages > CONFIG.MAX_PAGES
        ) {
            throw new Error("Unsupported PDF page count.");
        }

        return { pdf, task };

    } catch (error) {

        await task.destroy();

        throw error;
    }
}


// Render a single PDF page

async function renderPage(pdf, pageNumber) {

    const page = await pdf.getPage(pageNumber);

    let canvas = null;

    try {

        const original = page.getViewport({
            scale: 1
        });

        if (
            !Number.isFinite(original.width) ||
            !Number.isFinite(original.height) ||
            original.width <= 0 ||
            original.height <= 0 ||
            original.width > CONFIG.MAX_PAGE_DIMENSION ||
            original.height > CONFIG.MAX_PAGE_DIMENSION
        ) {
            throw new Error("Invalid PDF page dimensions.");
        }

        const scale = Math.min(

            3,

            CONFIG.MAX_IMAGE_SIDE /
            Math.max(
                original.width,
                original.height
            )
        );

        const viewport = page.getViewport({ scale });

        canvas = document.createElement("canvas");

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        const ctx = canvas.getContext("2d");

        if (!ctx) {
            throw new Error("Canvas is unavailable.");
        }

        await page.render({

            canvas,

            canvasContext: ctx,

            viewport,

            background: "#ffffff"

        }).promise;

        return canvas;

    } catch (error) {

        releaseCanvas(canvas);

        throw error;

    } finally {

        page.cleanup();
    }
}


// Crop metadata header

function cropHeader(sourceCanvas) {

    const canvas = document.createElement("canvas");

    canvas.width = sourceCanvas.width;

    canvas.height = Math.ceil(
        sourceCanvas.height * CONFIG.HEADER_RATIO
    );

    const ctx = canvas.getContext("2d");

    if (!ctx) {
        releaseCanvas(canvas);
        throw new Error("Could not crop metadata header.");
    }

    ctx.drawImage(

        sourceCanvas,

        0,
        0,

        sourceCanvas.width,
        canvas.height,

        0,
        0,

        canvas.width,
        canvas.height
    );

    return canvas;
}


// Remove scanner branding and bound recognized text

function cleanText(items) {

    if (!Array.isArray(items)) {
        return "";
    }

    return items

        .map(item => String(item.text || "").trim())

        .filter(Boolean)

        .filter(line =>

            !/scanned\s+with\s+paperstack|paperstack\.co\.in/i.test(line)
        )

        .join("\n")

        .slice(0, CONFIG.MAX_TEXT_PER_PAGE);
}


// Basic text sufficiency check.
// This is NOT a metadata confidence check.

function hasUsefulText(text) {

    return (

        text.length >= 100 &&

        (text.match(/\w{2,}/g) || []).length >= 12
    );
}


// OCR a canvas

async function recognizeCanvas(engine, canvas) {

    const results = await engine.predict(canvas);

    const result = results?.[0];

    if (!result || !Array.isArray(result.items)) {

        throw new Error(
            "OCR returned an invalid result."
        );
    }

    return {

        text: cleanText(result.items),

        lines: result.items.length,

        runtime: result.runtime || null
    };
}


// Release cached OCR engine

export async function disposeBrowserOCR() {
    if (engineInitialization) throw new Error("OCR is initializing.");

    if (activeJob) {
        throw new Error("OCR is currently processing a PDF.");
    }

    const engine = ocrEngine;

    ocrEngine = null;

    if (engine) {
        await engine.dispose();
    }
}


// Main exported metadata OCR service

export async function extractBrowserMetadata(

    file,

    {
        mode = "header",

        onProgress = () => {}

    } = {}

) {

    if (!["header", "full"].includes(mode)) {
        throw new Error("Unsupported OCR mode.");
    }

    if (activeJob) {

        throw new Error(
            "Another OCR request is already running."
        );
    }

    activeJob = true;

    const started = performance.now();

    let task = null;
    let originalCanvas = null;
    let headerCanvas = null;

    try {

        onProgress("Validating PDF...");

        await validatePDF(file);


        // Open PDF

        const opened = await openPDF(file);

        task = opened.task;

        const pdf = opened.pdf;


        // Initialize recognition models

        const engine = await initializeOCR(onProgress);

        const initialized = performance.now();


        // Render the first page

        onProgress("Preparing examination paper...");

        originalCanvas = await renderPage(pdf, 1);


        let result;

        let processingMode = mode;

        let pagesRead = 1;


        // Fast metadata header recognition

        if (mode === "header") {

            headerCanvas = cropHeader(originalCanvas);

            onProgress("Detecting examination metadata...");

            result = await recognizeCanvas(

                engine,

                headerCanvas
            );


            // If header has insufficient text,
            // fall back to the complete first page.

            if (!hasUsefulText(result.text)) {

                onProgress("Reading complete first page...");

                result = await recognizeCanvas(

                    engine,

                    originalCanvas
                );

                processingMode = "full";
            }

        } else {

            onProgress("Reading complete first page...");

            result = await recognizeCanvas(

                engine,

                originalCanvas
            );
        }


        let text = result.text;

        let recognizedLines = result.lines;

        const runtime = result.runtime;


        // Release first-page raster before reading another page

        releaseCanvas(headerCanvas);
        headerCanvas = null;

        releaseCanvas(originalCanvas);
        originalCanvas = null;


        // Second-page fallback when first page has too little text

        if (!hasUsefulText(text) && pdf.numPages >= 2) {

            onProgress("Checking the second page...");

            const secondCanvas = await renderPage(pdf, 2);

            try {

                const secondResult = await recognizeCanvas(

                    engine,

                    secondCanvas
                );

                text = [

                    text,

                    secondResult.text

                ].filter(Boolean).join("\n");

                recognizedLines += secondResult.lines;

                pagesRead = 2;

            } finally {

                releaseCanvas(secondCanvas);
            }
        }


        text = text.slice(0, CONFIG.MAX_TOTAL_TEXT);


        return {

            ok: true,

            source: "browser-ocr",

            engine: "PP-OCRv6",

            mode: processingMode,

            text,

            pagesRead,

            recognizedLines,

            runtime,

            timings: {

                preparationMs: Math.round(
                    initialized - started
                ),

                totalMs: Math.round(
                    performance.now() - started
                )
            }
        };

    } catch (error) {

        // Reset a failed engine so a future request can retry.

        const failedEngine = ocrEngine;

        ocrEngine = null;

        if (failedEngine) {

            try {

                await failedEngine.dispose();

            } catch {}
        }

        throw error;

    } finally {

        releaseCanvas(headerCanvas);

        releaseCanvas(originalCanvas);

        try {

            if (task) {
                await task.destroy();
            }

        } finally {

            activeJob = false;
        }
    }
}

// Scanner-only header OCR: read the exact processed first-page image embedded
// in the PDF, without re-opening or rasterizing the generated PDF.
export async function extractScannerHeader(imageBlob) {
    if (!(imageBlob instanceof Blob) || !imageBlob.size || activeJob) {
        throw new Error("Scanner header OCR is unavailable or busy.");
    }
    activeJob = true;
    const started = performance.now();
    let url, canvas, engine;
    try {
        engine = await initializeOCR();
        const initialized = performance.now();
        url = URL.createObjectURL(imageBlob);
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("Could not decode scan image."));
            img.src = url;
        });
        const width = image.naturalWidth, height = image.naturalHeight;
        if (!width || !height || Math.max(width, height) > CONFIG.MAX_PAGE_DIMENSION) {
            throw new Error("Invalid scan image dimensions.");
        }
        const scale = Math.min(1, CONFIG.MAX_IMAGE_SIDE / Math.max(width, height));
        const cropHeight = Math.max(1, Math.ceil(height * CONFIG.HEADER_RATIO));
        canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(cropHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas is unavailable.");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, width, cropHeight, 0, 0, canvas.width, canvas.height);
        const result = await recognizeCanvas(engine, canvas);
        if (!hasUsefulText(result.text)) return null;
        return {
            mode: "header", text: result.text, runtime: result.runtime,
            timings: { preparationMs: Math.round(initialized - started), totalMs: Math.round(performance.now() - started) }
        };
    } catch (error) {
        if (engine && ocrEngine === engine) {
            ocrEngine = null;
            try { await engine.dispose(); } catch { /* Retry via normal path. */ }
        }
        throw error;
    } finally {
        releaseCanvas(canvas);
        if (url) URL.revokeObjectURL(url);
        activeJob = false;
    }
}
