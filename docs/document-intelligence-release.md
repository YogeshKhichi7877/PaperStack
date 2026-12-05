# Document Intelligence V1: implementation and operating guide

Latest workflow update: [simplified AI proofreading and admin review](document-review-simplification.md) (4 December 2026). This includes the current verification limitations.
Checkpoint: 3 December 2026. This describes local code, not a deployed production release. No push, deployment, production reprocessing or destructive migration was performed. Earlier entries in the plan/README are historical; this report supersedes their statements about unfinished queue and figure integration.

Latest actual-paper results and repair details: [live verification report](document-intelligence-live-verification.md). That report supersedes the historical verification limitations below.

## Status and release gates

**Implemented:** Python parsing/OCR, source blocks and provenance, question grouping and validation, optional Gemini structure assistance, private artifacts, durable queue/recovery/cancellation, admin-only manual entry and review, publication into the existing Question collection, reviewed diagram delivery, permission checks, retention tools, benchmark and integration harnesses, and a worker container definition.

**Tested locally:** Node regression tests, React component tests, production frontend compilation, actual Python parsing/OCR of synthetic documents, synthetic PDF benchmark, and Playwright desktop/mobile review workflows. Final numbers and logs are listed below.

**Updated verification:** real private Cloudinary uploads/artifacts, isolated MongoDB/Redis, actual worker/OCR, admin publication and student desktop/mobile delivery have now passed using the Computer Graphics PDF with Gemini disabled. See the live verification report for the final rerun and Linux result. The deployed Render environment remains unverified and unchanged.

**Accuracy limitation:** no manually checked, authorized real-paper dataset was supplied. Real-paper accuracy is unknown. Passing synthetic tests is not a promise that every mathematical expression or scanned diagram is correct. Admin review remains intentional.

## Why queued jobs and unpublished questions occur

Redis stores jobs; it does not execute Python. With `DOCUMENT_PIPELINE=docling`, a separate process running `npm run worker:documents --prefix server` must be alive and share the API's Redis instance and MongoDB database. A valid Redis URL alone is insufficient. Different Redis databases, an absent worker, invalid parser configuration or failed service startup can leave jobs waiting. These are code-supported failure conditions; your actual Render root cause still needs its worker logs.

The worker now records a 45-second Redis heartbeat every 10 seconds. The admin status endpoint distinguishes a connected worker, no active worker, and an unreachable queue. A heartbeat establishes worker connectivity, not guaranteed success for every document. Saved jobs remain recoverable; starting the worker triggers recovery, followed by checks every 30 seconds. Keeping a real pending job queued during an outage avoids pretending it completed or deleting it.

Extraction and publication are separate. Extracted output is saved as **QuestionCandidate drafts**. `Ready for review` means extraction ended successfully enough to produce drafts. It is not a failed upload. Only **Approve and publish** creates a student-facing Question. The last approve/reject decision now completes the paper's review transactionally and updates its pending count. Source warnings remain available; “Complete” means review finished, not certified extraction accuracy. Older extraction output is not automatically approved.

## Architecture, changes and failure handling

```text
Approved PDF + recorded permissions
  → API saves Paper and queues an ID in Redis/BullMQ
  → dedicated Node worker claims a MongoDB lease
  → bounded Python subprocess
      → PDF preflight and page classification
      → Docling native parsing / selective RapidOCR
      → normalized blocks + page/rectangle/source references
  → rule-based question grouping
  → optional Gemini block-ID grouping for ambiguous structure
  → schema, ordering and source-coverage validation
  → private JSON artifacts + unpublished candidates
  → admin checks PDF, corrections, grouping and figures
  → approved existing Question records
  → question bank / practice / mocks / related-question views
```

The existing pipeline used text/rule extraction with OCR/AI fallbacks and processing in the API process. Text flattening, ambiguous numbering, page continuations and OCR symbol errors can produce incomplete boundaries; valid AI JSON alone cannot prove source coverage. The new path retains block identity and provenance and refuses to treat unchecked output as published content. The old parser remains available for compatibility, but its direct publication writer was removed: its new results also stage for review. A large obsolete commented-out Questions page implementation was removed.

Python preflight validates PDF signature, size, encryption, page count and dimensions. Pages are classified as digital, scanned, mixed, low-text or empty. Native extraction is preferred; OCR is selected for pages/regions that need it. Docling outputs are normalized into stable block IDs, reading order, physical pages and bounding boxes. Raw page JSON and normalized JSON are retained privately with hashes. Model assets are explicitly provisioned and checked; inference uses local models rather than downloading them for each request.

Grouping keeps subparts with their main question, carries continuation text across pages, preserves explicit OR relationships and only assigns supported marks. The validator checks unknown/shared/duplicate blocks, order, nested-part relationships, coverage and unresolved figures. Question text is reconstructed from source blocks rather than generated paraphrases. Admin edits are clearly recorded as corrections. Manually added questions naturally have no invented parser provenance.

Optional AI uses the existing Gemini-only `QUESTION_EXTRACTION_TEXT` route and isolated extraction credential. It receives bounded blocks and returns block IDs/relationships, not replacement question text. Input is capped at 250 blocks/60,000 characters; output at 10,000 tokens, with a 30-second total budget and no structural retry. Invalid or unavailable output falls back to the rule result with a warning. AI is default-off for the new structural pass. No paid account or active model is assumed.

Confidence flags are heuristics and review indicators, not measured probabilities. Source-coverage validation and the reproducible benchmark are distinct from those indicators. The baseline in `docs/document-intelligence-baseline.json` is synthetic text segmentation only; it is not a PDF/OCR accuracy baseline. The latest synthetic PDF benchmark preserved its one expected complete question and page references; `realPaperAccuracy` is null.

BullMQ uses queue `paperstack-documents-v1`, concurrency 1, three attempts and exponential backoff starting at 10 seconds. MongoDB run IDs, job IDs, leases and compare-and-swap guards protect recovery and cancellation. Terminal queue/database mismatches become a visible failure instead of looping forever. Retries create traceable attempts. Admin decision revisions and transactions prevent duplicate publication after a network retry. MongoDB must support transactions (Atlas or a replica set).

Private figure generation renders a selected source-PDF rectangle on the server, records its source hash and stores authenticated PNG bytes. Admin inspection/confirmation is bound to the current image, region, caption and question payload. Changes invalidate that confirmation. Publication copies the reviewed immutable asset reference and exposes only safe metadata. Student image requests verify current permissions, hashes, PNG dimensions and bytes; they never expose private storage IDs or signed URLs. Question, practice and mock renderers display diagrams with an explicit retry message if unavailable. Image display does not add image understanding to every existing AI grading tool.

## Database and API changes

- New collections/models: ExtractionRun, QuestionCandidate, DocumentBatch and DocumentFigureAsset. Paper retains processing state, leases, permissions and audits. Question retains the approved candidate/run link, hidden source structure and private figure asset, plus safe figure metadata.
- Existing Question consumers remain in use. Permission hooks protect new document-engine reads and linked answer/solution records; copied mock questions are rechecked. Revocation hides protected content rather than destroying source records. Legacy publications are not silently migrated into new permission rules.
- Admin extraction status/papers/jobs/paper/batch endpoints remain. Status now includes worker health. Admin candidate routes add manual drafts, permission records/impact, authenticated source PDF, edit/review/split/merge, ordering, cancellation, figure region/generation/retrieval/confirmation and review history.
- Public `GET /api/questions/:questionId/figure?version=<sha256>` serves only the reviewed image for a permitted published question with private/no-store caching and nosniff.
- Document storage/extraction/display/publication/practice permissions are separate. Docling publication requires publication and practice permission because existing study tools consume those questions. Admin manual entry is not available to students. Current permission behavior for legacy/manual text publications remains compatible with the pre-existing approval flow.

No production migration is required to start the new collections. Existing questions are preserved. Re-extraction creates new review drafts and must not be used as an automatic replacement for approved questions. Review for duplicates before approving a new run.

## Manual setup: local development

Run from `D:\PaperStack` with Node 20+ and Python 3.12:

```powershell
npm ci --prefix server
npm ci --prefix client
py -3.12 -m venv .cache/document-engine-venv
.cache/document-engine-venv/Scripts/python.exe -m pip install -r document-engine/requirements-parser.txt
Push-Location document-engine
../.cache/document-engine-venv/Scripts/python.exe -m app.provision_models --directory ../.cache/document-models
Pop-Location
```

Set these in `server/.env` (use your real secrets locally; do not paste them into chat):

```dotenv
DOCUMENT_PIPELINE=docling
DOCUMENT_PYTHON=D:/PaperStack/.cache/document-engine-venv/Scripts/python.exe
DOCUMENT_MODELS_DIR=D:/PaperStack/.cache/document-models
DOCUMENT_STRUCTURE_AI_ENABLED=false
```

Also configure the existing `MONGODB_URI` (transaction-capable database), `REDIS_URL` (real Redis connection string, not an HTTPS REST endpoint), `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, and optionally `CLOUDINARY_FOLDER`. API and worker must use the same values/database. Retain existing authentication and application settings. No new frontend secret is required. Real `.env` files were not changed.

If you deliberately enable structural AI, also set `DOCUMENT_STRUCTURE_AI_ENABLED=true`, `QUESTION_EXTRACTION_AI_ENABLED=true`, `QUESTION_EXTRACTION_GEMINI_API_KEY` and `QUESTION_EXTRACTION_GEMINI_MODEL` to a model available to your account. The existing default in code is not proof of availability or billing. Without these, native extraction/OCR still works.

Run three terminals:

```powershell
npm start --prefix server
```

```powershell
npm run worker:documents --prefix server
```

```powershell
npm start --prefix client
```

Keep the worker terminal running. A Windows Python path is valid only on that Windows machine, not Render. Set `DOCUMENT_PIPELINE=legacy` to use the compatibility parser instead; this does not migrate already queued Docling jobs. Existing Docling jobs need their worker or explicit admin cancellation.

## Render/Vercel deployment preparation

1. Keep the frontend on its existing Vercel deployment and API on its existing service. Deploy matching versions when you choose to release; this work has not been pushed.
2. Build `Dockerfile.documents` from the repository root for a **separate long-running background worker**. Its command is already `node server/workers/documentWorker.js`. The container includes Python, Node, parser dependencies and provisioned model files; it does not expose a parser HTTP endpoint.
3. Set the worker's MongoDB, Redis and Cloudinary values to match the API. Set `DOCUMENT_PIPELINE=docling` on both. The image sets Linux paths `/usr/local/bin/python` and `/opt/document-models`; do not copy Windows paths into it.
4. Start and verify the worker before enabling real document jobs. Check its startup log and the admin worker-status message. Set container memory/CPU limits appropriate to your PDFs and monitor actual peak usage; no production memory sizing was established here. Concurrency is intentionally one.
5. Verify a small authorized paper through extraction, admin approval, student display and retry before a bulk run. Linux image build, model provisioning/network access and live service checks are mandatory deployment gates still to perform.

The existing Node API needs the installed native canvas package for figure cropping. Python is required in the worker, not the API container for Docling execution. Model downloads occur during setup/build; runtime parsing verifies local assets. A worker crash must be restarted by the service supervisor.

## Admin workflow

1. Open **Admin → Question Extraction**. Verify the worker status. Use existing PDF upload/bulk import and approve paper metadata/contributions when required.
2. Under **Add questions manually / review drafts**, record the document permissions you actually have. Storage and extraction are required for the Docling path; source display is required for PDF review; publication/practice are required to publish Docling questions.
3. Start extraction for an existing paper, or let the approved upload flow enqueue it. No repeated clicks are needed. If initial upload could not enqueue before permissions were recorded, press Extract after recording them. Batch controls process papers independently.
4. When **Ready for review** appears, open drafts. Compare source pages/highlights and full wording. Keep Q2(i), Q2(ii) together; merge accidental splits or split incorrectly joined main questions. Correct text/marks only after checking the source.
5. For a missing diagram, select the source page/rectangle, save the region, generate the private image, view it, then confirm all labels and caption. Confirming the image alone does not publish the question.
6. **Approve and publish** acceptable drafts; reject unusable drafts. To enter questions yourself, add full text (including all subparts) in the admin manual form, save drafts, then approve them. Ordering controls arrange already published questions.
7. Once no pending drafts remain for the paper, its review completes. Students can then see approved questions and reviewed images. Source warnings and the audit trail remain.

For a failure, inspect the paper's processing stage/error and its extraction-run warnings, then the worker logs. A missing worker is a setup issue; missing models is a worker configuration issue; missing permissions needs an admin decision; uncertain content needs review. Retry failed work after fixing its cause. Do not delete the PDF or manually edit MongoDB statuses to force completion. Cancel a stuck job through the admin control if you intentionally want to stop it.

To reprocess with changed parser logic/version, first test the version locally, then use the admin forced re-extraction control. It creates new drafts without deleting approved questions. Check for duplicate content before approving a replacement run; source IDs and audit history are retained.

## Tests, maintenance and limitations

Run regression and build:

```powershell
npm test --prefix server
$env:CI='true'
npm test --prefix client -- --watchAll=false --runInBand
npm run build --prefix client
```

Python OCR tests require `PAPERSTACK_RUN_DOCLING_TESTS=1` and `DOCUMENT_MODELS_DIR`, then run the venv Python with `-m unittest discover -s tests -v` from `document-engine`. Synthetic fixtures are generated by `document-engine/tests/generate_benchmark_fixture.py`; the benchmark manifest format and commands are in `docs/document-benchmark-guide.md`.

For a real local queue/database check, start the disposable services in `document-engine/compose.integration.yml`, wait for health, then run `npm run documents:integration --prefix server`. This harness only uses its fixed loopback test ports and isolated data. See `docs/document-integration-guide.md`. It does not prove Cloudinary delivery.

Artifact and figure retention are deliberately **dry-run by default**, not automatic destructive cleanup. Create plans with `npm run documents:retention --prefix server -- --output artifact-plan.json` and `npm run documents:figures:retention --prefix server -- --output figure-plan.json`. Inspect those files before explicitly applying the matching command with `--apply --plan <file> --actor <admin-id>`; do not pass `--output` with apply. Optional `--days` defaults to 90 and `--limit` defaults to 50. Figure cleanup preserves candidate, published-question and audit references; deletion is fenced/retryable. Historical unknown orphan assets cannot be safely inferred and deleted.

New direct dependency pins include BullMQ 5.81.6, `@napi-rs/canvas` 0.1.80 and frontend `pdfjs-dist` 6.5.438. Python's exact direct/transitive pins are in `requirements-preflight.txt` and `requirements-parser.txt`, including Docling 2.154.0 and RapidOCR 3.10.0. Model hashes/manifests are in the engine's model-assets code. Preserve upstream package/model licenses; installing open-source software does not grant rights to uploaded academic PDFs.

Remaining release gates are external verification, not an assertion of production readiness: real Mongo/Redis worker lifecycle and transactions, Cloudinary authenticated storage/delivery, Linux container build, service restart behavior, and manually checked real academic papers. OCR math/complex layouts and multi-diagram pages still need human review. The current attachment UI supports one source crop per candidate; do not omit additional figures—include them in the crop when possible or withhold publication until the complete source is represented.

## Verification results at this checkpoint

- Backend: 641 passed, 4 environment-dependent skips, zero failures (`.cache/upgrade-backend-final.log`).
- Frontend: 128 passed across 38 suites (`.cache/upgrade-client-final.log`).
- Python: 16 passed, including actual Docling/RapidOCR synthetic runs (`.cache/upgrade-python.log`).
- Production frontend: compiled successfully (`.cache/upgrade-build-final.log`).
- Playwright: synthetic API fixtures at 1440px and 390px, no page errors or horizontal overflow; source PDF canvas, image review and student image decoding checked (`.cache/upgrade-browser-final.log`). Live storage is not exercised.
- Synthetic PDF benchmark passed (`.cache/upgrade-final-benchmark/report.json`); real-paper accuracy remains unknown.
- Live integration did not pass: local MongoDB was unavailable; Docker Linux engine was unavailable.

The complete changed/created file inventory is in [document-intelligence-files.txt](document-intelligence-files.txt). It includes all accumulated uncommitted changes, rather than claiming they were all authored in this final continuation.
