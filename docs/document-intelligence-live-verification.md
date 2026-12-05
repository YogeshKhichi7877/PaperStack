# Document Intelligence live verification — 3 December 2026

Latest workflow update: [simplified AI proofreading and admin review](document-review-simplification.md) (4 December 2026). This includes the current verification limitations.
This report supersedes the earlier synthetic-only verification checkpoint. Production paper/question records were not changed; no deployment or Git push was performed. The user explicitly approved test PDF/artifact uploads into new private Cloudinary folders. Test MongoDB databases use `paperstack_di_test_*` on loopback port 27028; Redis uses the isolated service on port 6388.

## What actually failed

1. **Hidden subprocess diagnostics:** Node discarded Python stderr, and the Python CLI replaced exceptions with a generic code. The old stored `PARSER_PROCESS_FAILED` does not contain an exit code or traceback, so its historical native-process cause cannot be reconstructed honestly. The exact failing Computer Graphics PDF was downloaded read-only and succeeded both with the original subprocess stdio settings and with the repaired bridge. There is no evidence that changing Gemini or reinstalling a particular dependency fixes that historical crash.
2. **Real source-content loss:** Docling classified the first-page exam table as `document_index`. The normalizer only understood `table`, producing an empty unknown block and losing the questions in those cells. Normalization now detects actual table-cell data independently of the layout label, preserves each cell once in row/column order and retains source references/geometry. Table rows are explicitly flagged for context review.
3. **OCR boundary issues:** An instructions heading without a colon and section headings with parenthetical or square-bracket qualifiers (including the actual `SECTION-C[Any FOUR]`) were not recognized. The scanner now handles those forms. A damaged number such as OCR `22` before “Answer the following questions” becomes an uncertain, source-preserving boundary; it is not silently changed to an invented Q2.
4. **Stuck uploads:** Permission denial after saving a PDF left an initial job looking queued, while Docling recovery excluded unversioned upload records. Non-retryable permission/state failures now become visible, actionable failures; saved PDFs remain intact. Recovery includes initial unversioned jobs, and batch history reflects later retries instead of retaining the original failed ingestion label.
5. **Misleading UI:** The error had no `stage`; formatting that missing value produced “Not Started.” The UI now shows only an actual stage and an actionable message. Worker failures record the stage that was executing.
6. **Real database bugs:** MongoDB rejected a Resource compound index containing both `branches` and `semesters` arrays. It is replaced by two valid indexes. Mongoose rejected multi-document transactional split creation without `ordered: true`; that option is now supplied. Both failures were reproduced against real MongoDB, not inferred from mocks.
7. **Private image delivery:** a subsequent real rerun reached image review but its private image GET returned 502. Delivery now logs only the safe upstream status/error code and retries transient timeouts/5xx responses up to three total attempts. Authorization, reference and image-integrity failures are not bypassed or retried as success.

The Resource index audit of the configured production database was read-only. It showed separate `branches_1` and `semesters_1` indexes, not the invalid compound index, so no production index deletion is required based on that audit.

## Error reporting and setup verification

- Python emits bounded structured diagnostics with exception class, stage, page and stack locations, without printing document text or environment values.
- Node captures bounded stderr, redacts configured secrets/URLs, and logs process exit code, signal and Windows native status when applicable. Python fault-handler output is enabled for native crashes. Timeout and startup errors are separately reported.
- Missing/damaged model sets and dependency failures have specific user-facing messages. Converter initialization errors fail the run rather than masquerading as empty page results.
- `python -m app.doctor --models <absolute-model-directory>` checks the installed versions, actual imports, model hashes, OCR model hashes and a real PyTorch CPU operation. It passed locally with Python 3.12.10, Docling 2.154.0, RapidOCR 3.10.0, ONNX Runtime 1.32.0 and PyTorch 2.15.0. `pip check` also passed.
- Bulk Docling processing now fills missing metadata using local source-text rules; it does not need Gemini and does not overwrite approved metadata.

## Actual end-to-end evidence

`server/scripts/document-real-integration.js` uses the inspected Computer Graphics PDF, real authenticated HTTP admin routes, actual private Cloudinary storage, a separate worker process, real MongoDB transactions and real Redis jobs. It does not replace the parser, storage or database with mocks.

The runner is deliberately pinned to the inspected PDF SHA-256 because its reviewed Q3 transcription and source rectangle must not be applied to another paper. It saves a report, worker log, source crop and desktop/mobile screenshots under `.cache/real-integration-<id>/`. Unreviewed drafts are asserted absent from the student question bank before publication. The test explicitly records permissions and metadata; it does not bypass these checks. One visually checked Q3 is corrected and approved; other test drafts are rejected rather than falsely certified as accurate.

Verified flow: real PDF upload → permission check → queued job → worker startup/recovery → actual Docling/RapidOCR → source validation → private artifacts and drafts → admin correction → source-hash/rectangle validation → actual PNG generation/storage/read → image confirmation → transactional publication → student question/image endpoints → actual React student page at 1440px and 390px. Gemini is disabled throughout.

The separate local queue integration harness also verifies duplicate delivery, graceful worker restart recovery, rollback, split/merge retry identity, competing edits, idempotent approval, permission revocation, ordering and the unique active-batch constraint.

## Manual actions

1. Restart the API and document worker to load the modified code, and rebuild/restart the frontend. No new mandatory environment variable was introduced by this repair.
2. Keep `DOCUMENT_PIPELINE=docling`, the correct absolute `DOCUMENT_PYTHON` and `DOCUMENT_MODELS_DIR`, and matching API/worker MongoDB, Redis and Cloudinary settings. `DOCUMENT_STRUCTURE_AI_ENABLED=false` is supported and tested.
3. Retry the failed Computer Graphics extraction from the admin panel after restarting. This repair did not change the original failed production job or reprocess production papers automatically.
4. If an upload reports permission required, record the permissions in admin review, then retry. Review metadata and complete questions before publishing; OCR mistakes and questionable numbering still need a human decision.
5. If Python fails again, use the new worker diagnostic's exit status/exception rather than guessing from `PARSER_PROCESS_FAILED`. Do not manually change MongoDB statuses to force completion.

## Linux and environmental limits

The original Linux build unnecessarily downloaded CUDA libraries even though the parser forces CPU execution. It failed a wheel-integrity check after an incomplete CUDA download. The Dockerfile now explicitly installs matching CPU-only PyTorch/torchvision wheels and runs `pip check`; integrity checks were not disabled.

The Docker Mongo image reported executable format/I/O errors on this machine, so actual transaction tests used the official Windows MongoDB 7.0.48 executable in an isolated D: data directory. This machine also temporarily had only about 1 GB free on C:, so the disk-heavy build was stopped rather than filling the drive. Docker/Linux verification results must be read separately from the successful Windows end-to-end result.

No benchmark percentage for real-paper accuracy is claimed. The source PDF is a scan, and several formulas/characters need correction. The successful integration proves execution, review, storage, permissions and delivery for this paper; it does not prove error-free OCR for every paper or certify production hosting capacity. Test images include an actual cropped question scan; this checks the image attachment pipeline, not automatic semantic diagram recognition.

## Regression evidence for this repair

- Backend: 650 tests, 646 passed, 4 skipped, zero failures (`.cache/repair-backend-final3.log`).
- Frontend: 128 tests in 38 suites passed; production build compiled successfully (`.cache/repair-client.log`, `.cache/repair-build.log`).
- Python: 17 tests passed, including real OCR (`.cache/repair-python-tests.log`).
- Node-to-Python bridge: 10 tests passed without skips (`.cache/repair-real-python-bridge.log`).
- Real local MongoDB/Redis integration: nine checks passed (`.cache/repair-live-queue.log`). This separate suite uses synthetic parser/storage adapters; the Computer Graphics end-to-end run uses real parser and storage.
- The isolated MongoDB 7.0.48 archive matched the official SHA-256 file.

## Using the repaired workflow

Open **Admin → Question extraction**. Upload the PDF or select its existing paper. Record storage/extraction/display permissions where required and check the subject/year metadata. Start extraction once. With the document worker running, the job moves through parsing, question grouping and validation to **Ready for review**.

Review the complete question against the source PDF, especially mathematical symbols, uncertain OCR numbering and page continuations. Edit text, merge/split drafts if needed, or add questions manually in the admin panel. For a needed diagram, select its source region, generate the private image, inspect it, and confirm it. **Approve and publish** makes the reviewed question available to students. Reject unwanted drafts; completing every review decision marks the paper complete. Extraction alone does not publish unreviewed content.

If a run fails, the panel shows its actual stage and safe error message. Use the worker log for the process exit/exception details, correct the reported setup or permission issue, then retry. Saved PDFs and existing published questions are retained.
