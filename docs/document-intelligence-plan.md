# Current checkpoint — 3 December 2026

Read the [current implementation and setup report](document-intelligence-release.md) first. Queue integration, staging, reviewed figure publication, student delivery and retention are now implemented locally. Deployment and live-service verification remain required. The entries below are a historical work log; statements about unfinished components reflect their date, not the current implementation.

---

# Document Intelligence V1 — implementation work log

Requested 2026-11-27. Keep changes local: no GitHub push, deployment or production migration.

## Verified current architecture

- React 19 / CRA client, Express 5 / Node server, Mongoose 9 / MongoDB.
- Upload Center is in client/src/App.js; PDF bulk client uses bulkPaperImportApi.
- Single upload is in server/index.js; bulk routes delegate to bulkPaperImportService.
- Paper already stores original filename, Cloudinary identifiers, SHA-256, batch,
  canonical metadata, processing lease and most document metadata. Extend Paper;
  do not add another Document collection for the same original PDF.
- Cloudinary is configured in server/cloudConfig.js. No R2, Docling, RapidOCR or
  BullMQ integration was found in the application source search.
- paperProcessingQueue dispatches backgroundJobService jobs inside the API
  process. Paper provides durable lease/recovery state, not a separate worker queue.
- paperTextService uses pdf-parse and the existing visual AI provider for OCR.
- questionBlocksService groups main questions; questionExtractionRules assigns
  marks and rule confidence. freeAiQuestionService still accepts model-written text.
- questionExtractionService.persistQuestions writes directly into Question.
  High-confidence extracted records can have needsReview=false, which public
  question routes accept. This is the publication boundary V1 must replace.
- AdminModerationPage and adminModerationRoutes already edit/approve questions.
  Reuse their design and subject/question serializers for candidate review.
- Original/source PDF and uncertain-result checks improved in v4, but source
  block IDs, bounding boxes, independent run history and candidate staging remain absent.

## Implementation chunks and gates

1. Audit and baseline: finish tracing upload, deletion, moderation, downstream
   queries and provider telemetry. Run current synthetic fixtures; maintain gold
   expectations separately from outputs. Unknown metrics remain null.
2. Contracts: versioned ExtractionRun and QuestionCandidate; normalized blocks,
   hierarchy and validation schemas; separate permission state on Paper. No
   student-visible replacement collection. Preserve approved historical records.
3. Parser: review package AND model licenses, pin compatible versions, implement
   pypdf preflight and Docling/RapidOCR adapter. Prefer an isolated Python process
   inside a dedicated worker container, avoiding a new publicly exposed service.
   Preserve native artifacts in object storage; database stores references.
4. Segmentation/validation: extend the existing scanner with layout evidence,
   stable block references, explicit parts/alternatives and coverage accounting.
   Replace free-form AI question rewriting with validated block-ID assignments.
5. Candidate publication: every new extraction stages candidates; only explicit
   authorized admin approval maps to existing Question documents. Audit corrections
   and make retries and approvals idempotent. Test every student read path.
6. Manual entry and review: select an existing paper, add multiple full questions,
   nested parts, marks, source pages and OR choices; save/resume draft; preview;
   save for admin review. Manual entry is ADMIN ONLY, exclusively under Admin →
   Question Extraction. Do not add student manual-entry routes or UI. Admins use
   the editor and an explicit approval action.
   Include side-by-side PDF, split/merge/reorder, missing-figure flags and audit history.
7. Worker: one authoritative BullMQ document queue, dedicated Node worker,
   bounded retries/concurrency, cancellation and crash recovery. Fail clearly if
   required Redis is unavailable; no silent process-local production fallback.
8. Release checks: backend/frontend/Python tests, production build, source coverage
   and gold-data comparison, dependency/license inventory, environment/deployment
   instructions and remaining limitations. Do not claim production readiness from
   synthetic tests alone.

## Cleanup policy

Remove obsolete extraction functions only after replacement paths and tests pass.
Do not remove legacy upload endpoints until callers and API compatibility are
accounted for. Keep unrelated product code out of this change. The v4 grouping
adapter is currently used; it is not dead code merely because it will be replaced.

## Baseline policy

Previous v4 tests are historical evidence, not a new-engine benchmark. Public
sample PDFs from earlier diagnostics are not a manually labelled gold corpus.
Keep real PDFs outside Git; record permission and reference provenance before
benchmarking. No measured production accuracy or per-paper cost is established.

## Status

Planning and initial architecture trace recorded. Baseline harness and synthetic
gold expectations implemented in server/scripts/benchmark-document-extraction.js
and server/testFixtures/documentGold.js. Measured output is saved in
docs/document-intelligence-baseline.json; it covers text segmentation only.

Source-block contracts and structural validation implemented in
server/services/documentStructureService.js. The service rejects arbitrary AI
text, invalid block/page references, duplicate ownership and hierarchy cycles;
reconstructs source wording; reports unassigned blocks and missing evidence;
and always returns publishable=false. It is not connected to production routes.
Eight focused tests passed on 2026-11-27. No new dependency was introduced.

## Execution checkpoint — 2026-11-27

Scope correction from the user: manual questions are exclusively for admins,
inside Admin → Question Extraction. No student manual submission feature will be
added. Repository inspection confirmed the editor has no student-page caller;
all candidate routes already use `authenticateAdmin`. Added a real JWT/HTTP
regression test for anonymous and student denial of list/add/edit/review requests.

Node → Python preflight subprocess bridge completed, with fixed
module invocation, strict output validation, timeout, bounded files and cleanup.
Validated the bridge against a generated digital PDF and malformed PDF using the
local pinned Python environment. The subsequent parser stage is described below;
production queue integration remains pending.

Implemented locally:

- ExtractionRun and QuestionCandidate models; candidate staging behind
  `DOCUMENT_ENGINE_STAGING=true`. This is a transitional opt-in and is **not**
  the final production policy. The existing default extraction path still runs.
- Admin-only candidate list/manual-entry/edit/review routes, mounted at
  `/api/admin/question-candidates`. New manual questions stay pending until
  explicit approval. Pending edits use revision compare-and-swap and audit
  before/after values; published candidates cannot be edited through this API.
- Approval maps into the existing Question collection in a Mongo transaction,
  preserves existing keyed questions, and retains candidate/run references.
  Retrying an already completed decision does not publish another question.
- Extraction-page manual editor: multiple questions, full subpart text, preview,
  optional marks/pages, saved candidate editing, approval/rejection, warnings.
  Save failures retain the entered form text.
- Source-block segmentation reuses the existing numbering scanner, preserves
  source wording, links OR alternatives, retains cross-page groups, and flags
  ambiguous/compound blocks. Real Docling output now passes this service in an
  integration test; production worker wiring is still pending.
- Python PDF preflight in `document-engine`: size/header/encryption/page count/
  dimension checks and per-page native-text/image classification. Pinned pypdf
  and Pydantic installed only in `.cache/document-engine-venv`.

Verified at the previous application checkpoint (before full parser work):

- 80 frontend tests across 24 suites pass; production build compiles successfully.
- 19 processing integration tests pass, including staged synthetic PDF extraction
  that retains subparts and leaves historical published records untouched.
- Candidate service tests cover validation, edit conflicts, audited corrections,
  approval mapping and repeated approval. Mongo calls are mocked: a real replica
  set transaction/rollback/concurrency test is still required before deployment.
- Six Python preflight tests pass using generated PDFs, including image-only and
  mixed-content routing. These are not OCR transcription tests.
- Full backend suite: 509 tests pass, zero failures. The first sandboxed run was
  blocked by localhost EACCES; the rerun with localhost access passed in 122 s.
- `git diff --check` passes. No live database, production Redis, AI provider,
  browser visual inspection or real OCR engine was used in these checks.

Still required before the requested V1 is complete:

1. Finish ingestion/deletion and permissions audit; consistently enforce separate
   storage, extraction, display, publication and derived-practice permissions.
2. Connect parser artifacts to private object storage and validate the pinned
   parser dependencies on the Linux worker platform. Windows local parsing is
   implemented; no production artifact-storage adapter is configured yet.
3. Wire block normalization/segmentation, independently validated marks and
   selective block-ID AI structuring into the actual processing worker.
4. Complete admin-only saved drafts, source PDF comparison,
   split/merge/reorder, figure review and stable administrator audit identity.
5. Replace the process-local production queue with the dedicated BullMQ worker;
   test retry/cancellation/recovery/Redis failure. No queue dependency added yet.
6. Make candidate staging mandatory for new production extraction after those
   integration tests pass; remove the obsolete extraction paths at that point.
7. Real authorized PDF gold corpus and end-to-end OCR/layout/cost benchmark.

No existing extraction code was deleted: it still has active callers and remains
the default path. Deleting it now would break uploads and extraction. No GitHub
push, deployment, production DB migration or real-paper reprocessing performed.

## Docling parser stage — implementation

- Installed Docling 2.154.0 and RapidOCR 3.10.0 with pinned transitive Python
  dependencies in the ignored local venv. See document-engine/DEPENDENCIES.md,
  dependency-inventory.json and requirements-parser.txt for licences and versions.
- Provisioned immutable layout/table model revisions and hash-checked bundled
  OCR weights. Inference uses local artifacts with Hugging Face offline mode.
- Added selective native/region/full-page OCR, raw Docling JSON per physical
  page, source-preserving block normalization, top-left bounding boxes and
  raw-item provenance. Missing regions, figures and formulas retain review flags.
- Added per-page failure reporting, limits, CPU thread controls, and cleanup.
- Extended the private Node subprocess interface with parseDocument. It validates
  normalized output and requires a caller-provided artifact storage sink before
  temporary files are deleted. It does not expose a public parsing endpoint.
- The real Node → Python → Docling → segmentation integration test passes:
  two digital pages containing Q2(i)/Q2(ii) become one parent candidate with
  source pages [1, 2], while both raw page artifacts reach the storage callback.
- A real scanned-PDF test passes using bundled RapidOCR: both question subparts
  retain their wording and bounding boxes. Generated fixtures are not a measured
  benchmark of the academic collection. A real mixed-PDF test also passes:
  native text appears once and text in the embedded image is recognized.
- Final parser-stage checks: 16 Python tests pass with actual-model tests enabled;
  all seven Node parser tests pass with the real Docling integration enabled;
  dependency compatibility (`pip check`) and `git diff --check` pass. Existing
  source-block/segmentation tests also pass. No production documents were used.

This completes local parser implementation, not the full V1 rollout. The existing
production extraction path remains unchanged; private storage, durable worker,
AI structural analysis, review UI and real-paper evaluation remain release gates.

## Private artifacts and durable worker — local implementation

- Added authenticated Cloudinary raw artifact storage with SHA-256 manifests,
  bounded file validation, reference persistence before local cleanup and scoped
  best-effort cleanup on failure.
- Added opt-in `DOCUMENT_PIPELINE=docling` queue routing and dedicated BullMQ worker
  (`npm --prefix server run worker:documents`), concurrency one, bounded retries,
  Mongo leases, stable job IDs, retry-run evidence and queue-state reconciliation.
- Worker flow now connects saved PDF → Docling → private artifacts → source blocks
  → grouped question candidates → admin review. It does not auto-publish.
- Added admin-only explicit permission recording, enqueue/worker gates and
  publication/practice permission checks for new-engine candidates.
- Backend regression: 525 passed, 0 failed, 3 skipped. Focused tests use mocked
  storage/Redis/Mongo; actual parser tests were verified in the preceding stage.
- Real Redis lifecycle testing is blocked by unavailable Docker Desktop. Live
  Cloudinary and Mongo transaction checks, Linux packaging, source-review UI,
  AI structure assistance and real-paper evaluation remain release gates.
- Instructions and limitations are in document-engine/README.md. No production
  flags changed, papers reprocessed, code pushed or legacy active callers removed.

## Admin permission and provenance controls — next increment

- Admin Question Extraction now includes an explicit permission editor alongside
  manual entry and candidate review. Missing grants default to denied; source
  reference is required; expiry requires a timezone and is normalized to UTC.
- The admin-only candidate list returns the saved permission record. Tests cover
  student/anonymous denial, invalid permission payloads, recorded admin identity
  and retrieval. No new student route or public artifact URL was introduced.
- Candidate review displays source page ranges, source block/artifact references
  and structural validation issues. This is provenance inspection, NOT the planned
  side-by-side source PDF viewer or bounding-box overlay; those remain pending.
- Permission changes do not retroactively retract published content or alter
  legacy PDF access; the editor states that limitation explicitly.
- Docker engine remains unavailable, so real Redis lifecycle verification is
  still blocked. Live Cloudinary/Mongo transaction checks were not performed.

Validation for this increment: five frontend tests pass, the admin HTTP endpoint test passes (including denial and permission validation checks), and the production frontend build succeeds. Browser visual verification was not performed.

## Admin source PDF comparison — local implementation

- Added admin-only GET /api/admin/question-candidates/paper/:id/source. It checks
  original-display permission and expiry, uses the existing size-bounded approved-
  host download helper, rejects non-PDF headers and returns private/no-store bytes.
  It does not return the original storage URL or put admin credentials in a URL.
- Added an opt-in side-by-side PDF preview in candidate review, with candidate
  first/last page buttons and a separate-tab fallback. Narrow screens stack the
  panels. Page fragment support depends on the browser's native PDF viewer.
- The browser fetches using admin headers, reuses its local blob for page jumps,
  aborts pending requests on close and revokes object URLs on cleanup. Closing a
  preview does not revoke copies already opened/downloaded by an authorized admin.
- Seven frontend tests pass. Admin HTTP tests cover anonymous/student denial,
  missing/expired display permission, PDF/no-store response and non-PDF rejection.
  Those HTTP tests mock storage; live Cloudinary delivery remains unverified.
- Region bounding-box overlays, real-service lifecycle testing, structural AI and
  collection-wide accuracy evaluation remain pending. No production changes.

## Browser verification and review styling

- Added client/scripts/verify-document-review-browser.cjs: serves the production
  build on a temporary localhost port, mocks admin/API responses and a two-page
  synthetic PDF, blocks all other external requests, and cleans up browser/server.
- Verified 1440px desktop and 390px mobile: no horizontal overflow, side-by-side
  versus stacked layout, first/last candidate page navigation, exactly one source
  request, auth headers and preview close. No page JavaScript errors occurred.
- Screenshots exposed default browser form controls. Added scoped theme styles,
  spacing, usable button heights and visible keyboard focus to the review panel.
  Rebuilt successfully and reran browser checks after these changes.
- Important limit: native PDF contents appear blank in headless Chromium. These
  checks establish UI/layout and fetching behavior, NOT successful PDF visual
  rendering. Verify in a normal browser before release; source-region overlays
  are still pending. Live Redis/Cloudinary/Mongo tests were not performed.
- Docker engine still unavailable (desktop-linux named pipe missing).

To repeat from the repository root after building the client: install
playwright-core into the ignored .cache/browser-qa directory, set
PLAYWRIGHT_CHROMIUM_PATH to an installed Chromium executable, then run
`node client/scripts/verify-document-review-browser.cjs`. PLAYWRIGHT_MODULE may
point to a different installed playwright-core module. Results and screenshots
are saved under .cache/document-review-*. No real admin credentials are used.

## PDF canvas renderer — blank-preview correction

- Replaced the native iframe with lazily loaded PDF.js 6.5.438 (Apache-2.0),
  bundled with its matching local worker. No CDN or public document URL is used.
- Rendered canvas uses bounded pixel dimensions, cancels obsolete render tasks,
  destroys document loading tasks on unmount and retains the separate-tab fallback.
  Invalid page references and load/render failures show explicit errors.
- Added expandable embedded page text for accessibility. Scanned pages without
  embedded text state that limitation; this viewer does not perform OCR.
- Desktop/mobile Chromium checks now assert actual dark pixels and the correct
  first/second page text, not merely an iframe URL. Screenshots were inspected and
  show visible PDF content at 1440px and 390px, without horizontal overflow.
- Production build and seven component tests pass. This resolves the preceding
  headless blank-preview limitation for the synthetic native PDF fixture. Real
  scanned/math/font-heavy paper validation and source-region overlays remain.
- npm reports 44 frontend dependency advisories (13 low, 7 moderate, 22 high,
  2 critical); none names pdfjs-dist. No forced dependency upgrades were applied.
- PDF.js package requires Node >=22.13.0 (or >=24) for its tooling; local verification
  used Node 26.3.1. Confirm the frontend deployment build runtime before rollout.

## Source-region highlighting

- Parser provenance now records top-left bounding boxes with physical page size
  and coordinate origin. The Node bridge accepts these fields and checks that
  each provenance box agrees with its source block before staging candidates.
- Selecting a candidate's source page shows that candidate's saved regions over
  the PDF canvas. A checkbox hides the overlay for unobstructed reading.
- The overlay uses responsive percentages and only accepts finite, in-bounds,
  positive-area boxes with matching page dimensions. Rotated/cropped or mismatched
  page spaces are deliberately not highlighted. Missing/older provenance shows
  a manual-comparison message; no boxes are inferred from text.
- Browser fixture checks pass at 1440px and 390px, measuring box alignment relative
  to the canvas and testing the toggle, PDF text/pixels and close/reopen behavior.
  The mobile screenshot was inspected and the highlight covers the fixture text.
- Nine frontend tests, four Python normalizer tests and the production build pass.
  Newly processed candidates gain this metadata; existing production papers were
  not reprocessed or modified. Real paper accuracy and rotated/cropped coordinate
  support remain separate validation work.
Real parser/worker verification completed: all 11 Node tests passed with actual Docling models enabled, including coordinate metadata crossing the Node contract and cross-page subpart grouping. No skipped tests in this run.

## Guarded AI structure assistance — implementation

- Added an opt-in worker step using the existing QUESTION_EXTRACTION_TEXT routing.
  Requires DOCUMENT_STRUCTURE_AI_ENABLED=true and the queued admin allowAi choice.
- Only ambiguous rule output is considered. Bounded source-block input and output,
  deadline, zero retry rounds and default-off behavior limit unintended calls.
- Strict structural output forbids generated text/marks/answers. Coverage, reading
  order, block ownership, part hierarchy and alternative IDs are validated; empty
  figures cannot be silently omitted. Invalid/provider-failed output falls back
  to the original rule candidates, preserving text and symbols.
- Accepted relationships reconstruct original source text, retain region provenance
  and remain unpublished pending admin review. Run/result metadata records AI
  decision, reason, version and source hash. Admin status reflects configuration.
- No production flags, credentials or documents changed. No live AI request made.
  Real-paper semantic quality, provider cost/latency and large-document chunking
  remain unverified/unimplemented respectively. Setup is in document-engine/README.md.
Validation: full backend suite passed 532 tests, failed 0 and skipped 3 optional parser tests; a subsequently added worker AI-audit integration test also passed in the focused 11-test run. Provider behavior was simulated; no live AI accuracy claim is made.

## Admin cancellation — local implementation

- Admin-only cancel endpoint is bound to exact paper/job/version and records the
  actor. MongoDB lease invalidation is authoritative even when Redis is offline.
- Queued jobs skip cancellation markers; running workers check boundaries/heartbeat
  and can abort the Python subprocess. Late writes are fenced by the lease token.
- Final saving and cancellation compete atomically; cancellation is refused after
  saving begins. PDF, published questions and earlier private artifacts are retained.
- Admin UI exposes Cancel processing only for active V1 jobs, disables it during
  final save and reports errors without claiming cancellation succeeded.
- Tests cover stale IDs, cancelled redelivery, download-stage cancellation, repeat
  requests, final-save races, Python interruption and three UI cases. Live Redis
  lifecycle testing remains pending. Setup and timing limits are in the README.
Validation: full backend regression passed 540 tests with 0 failures and 4 optional tests skipped. Focused parser checks with Python configured passed 19 tests (1 full-model test skipped), including subprocess cancellation. All three cancellation UI tests passed and the production frontend build succeeded. No production processing or deployment was performed.

## Conservative artifact retention — implementation

- Added default-read-only operator CLI and JSON deletion plans, expiring after
  24 hours. Apply is explicit and revalidates manifest fingerprints/protection.
- Only old failed V1 runs without any candidate/published evidence and without
  current/active paper references qualify. Missing papers are protected.
- Validates exact authenticated/raw JSON keys under the paper/run namespace;
  source PDFs and public uploads are never eligible. Per-run lease, per-asset
  deletedAt and retained hashes/history support retry after partial failure.
- Seven focused tests pass, including dry-run no writes, ownership checks,
  protection changes, stale plans, lease contention and provider failures.
- No real database/storage cleanup executed. Live Cloudinary/Mongo checks,
  account-wide orphan discovery and automatic scheduling remain pending.
Validation: full backend suite passed 547 tests, failed 0 and skipped 4 optional tests. The CLI disables automatic collection/index creation, including during dry runs. Syntax check passed; no cleanup command was executed against configured services.

## Permission revocation — impact-report increment

- Inspection confirmed copies/references across GeneratedMock, PracticeSession,
  Question, AiAnswerCache, QuestionSolution and QuestionAttempt. Source-only status
  changes would not establish complete revocation, so enforcement remains pending.
- Added an admin-only, no-store impact endpoint and an on-demand panel inside
  Document permissions. It classifies saved grants and counts explicit linked
  records without returning student identities or mutating/deleting any content.
- Bounded to 1000 published V1 candidates and discloses partial coverage, live-read
  consistency and untracked/legacy copies. Missing data is not shown as a successful
  zero-impact check. UI explicitly says revocation enforcement is not implemented.
- Five new service tests and seven focused UI tests pass, including missing/expired
  grants, partial reports, no mutation, no downstream queries for empty scope and
  visible request errors. No production services or data were changed.
Final validation: backend regression 552 passed, 0 failed, 4 optional tests skipped; seven focused frontend tests passed; production frontend build succeeded. This increment completes the impact report only, not end-to-end revocation enforcement.

## Permission enforcement — read-time guards

- Added current-parent-grant checks for new-engine Question reads/counts/aggregates,
  preserving legacy behavior and existing query filters. Expiry requires no job.
- Linked QuestionSolution/AiAnswerCache reads hide restricted IDs; generated-mock
  evaluation filters copied content. Existing regeneration/practice/tutor source
  lookups inherit Question guards. Student attempts/ratings and stored content stay.
- Permission edits append hidden actor/grant audit entries. Trusted retention and
  impact queries retain visibility of protected evidence via an internal-only bypass.
- Tests cover filter preservation, aggregate first stages, real Mongoose hooks,
  copied mocks, durable caches, and fail-closed permission lookup errors.
- Scope excludes downloaded/in-flight/unlinked content and legacy PDF access.
  Live MongoDB concurrency, full route-level integration and large-dataset query
  performance remain unverified. No deployment or production index changes.
Validation: full backend suite passed 558 tests with 0 failures and 4 optional skips. After adding three more access cases, the focused access/impact/retention run passed all 21 tests. Seven existing focused UI tests and the added enforced-report UI case passed. Frontend production build succeeded in .cache/document-access-client-build after an EPERM in the normal build directory. No production data changes or deployments.

## Durable extraction batch coordination — 2026-11-28

- Added a bounded Mongo-backed batch snapshot for the opt-in document pipeline.
  Existing admin batch/status endpoints retain their response contract.
- Recovery advances child jobs without holding an OCR worker slot. A renewable
  coordinator lease fences updates; a persisted per-paper batch ID closes the
  child enqueue/bookkeeping crash window, including force-mode completion.
- Transient failures remain recoverable; cancelled, replaced and ineligible
  children are reported without automatic restarts. API recovery catches errors
  so a database outage does not escape its timer as an unhandled rejection.
- Legacy processing remains supported. No unrelated code removal; its callers
  still require the old queue. Interrupted unsaved HTTP upload bytes are outside
  this increment. Historical batch navigation is not added.
- Validation: full backend suite 570 passed, 0 failed, 4 optional skips. The first
  sandbox run could not connect to local HTTP fixture servers; the authorized
  rerun completed successfully. New coordinator/queue cases cover durable child
  tracking, crash adoption, permission denial, cancellation, lease contention,
  transient outages, active-batch deduplication and bounded selection.
- Remaining gate: live Mongo unique-index/concurrency and Redis worker restart
  verification. No deployment, production mutation, commit or push performed.

## Admin candidate review history — 2026-11-28

- Completed the planned audit-history display inside Admin → Question Extraction.
  Each saved candidate now has a collapsed Review history control showing persisted
  actions newest first, actor/time, publication/rejection status, and original or
  before/after correction snapshots. Full text preserves line breaks and symbols;
  changed fields are labelled and unknown values remain explicitly unrecorded.
- Uses the existing admin-only candidate response and saved audit array. No new
  public endpoint, synthetic historical events, database mutation or restore action.
  Extraction candidates without admin actions report that no actions are recorded.
- History renders ten events at a time with Show older actions. This bounds the
  initial rendered list, not the existing API payload size; server-side history
  pagination is not part of this increment. Compare panels stack on mobile.
- Validation: eight focused frontend tests passed; ten existing admin authorization
  and candidate service tests passed. Production build compiled successfully to
  .cache/candidate-history-client-build. Synthetic Playwright checks passed at
  1440px and 390px with no overflow or JavaScript errors; before/after screenshots
  inspected. Existing PDF rendering, source highlighting and reopen checks passed.
- No backend behavior changed, live services accessed, deployment or GitHub push.
  Remaining broader gates include live Redis/Mongo restart/concurrency tests,
  real-paper benchmarking and the other unfinished review operations in chunk 6.

## Missing-figure review gate — 2026-11-28

- Added admin-only figure decisions on pending candidates: missing/resolved, a
  required rationale, actor/time, revision increment and an audit event. The
  existing extraction warning and source references are retained unchanged.
- Approval rejects unresolved MISSING_FIGURE warnings or manual missing flags on
  the server. The admin UI disables approval while leaving rejection available.
  Resolutions are explicit admin attestations, not automatic image verification.
- Corrections after a resolution reopen the figure check and audit that transition.
  Compare-and-swap prevents stale decisions; approved/rejected candidates cannot
  have their figure decision rewritten through this endpoint.
- The responsive review panel uses existing styles and shows a visible resolved
  heading after saving. Audit history displays the decision and rationale.
- Validation: backend suite 576 passed, 0 failed, 4 optional skips; 12 focused UI
  tests passed; production build succeeded. Synthetic Playwright checks passed at
  1440px and 390px, including blocked approval, save/reload, enabled approval after
  resolution, no horizontal overflow and no browser JS errors. Screenshots viewed.
- Scope: no figure crop/attachment support, retroactive unpublishing or claim that
  the supplied image was inspected automatically. Required absent images must stay
  flagged. Split/merge/reorder and live database/queue integration remain separate.
  No production changes, deployment or push.

## Admin merge of separated question drafts — 2026-11-28

- Added a complete two-draft merge operation under Admin → Question Extraction.
  Admin chooses first/second draft, can swap order, enters the parent number and
  previews exact combined text before saving. Unsaved editor work disables merge.
- Server requires distinct current pending candidates from the same paper, run and
  payload version; rejects published references, stale revisions, active processing
  and text exceeding 30,000 characters. Text is concatenated without AI rewriting.
- A Mongo transaction creates a pending combined candidate and marks originals
  superseded using revision fences. Originals, their payloads and audit histories
  remain intact. Stable operation identity makes a lost-response retry return the
  existing merged candidate. No published Question record is changed.
- Combined candidate retains run/version, source block/provenance references,
  source page span where known, warnings and explicit original candidate links.
  Marks are unknown rather than summed. Structured part/alternative assignments
  are not blindly copied across parents; original assignments remain in retained
  source candidates and the merged structure is flagged for explicit review.
- Figure resolutions reopen after merging. Normal figure/permission/publication
  checks still apply. Audit UI shows merge lineage and the combined snapshot.
- Validation: 586 backend tests passed, 0 failed, 4 optional skips; 15 focused UI
  tests passed. After explicit dropdown labels were added, all three merge UI
  tests passed again and the production build succeeded. Playwright completed
  preview/save checks at 1440px and 390px with no overflow or JS errors; both
  screenshots inspected. Browser persistence is synthetic. Transaction/rollback
  tests use mocks, not live MongoDB concurrency or replica-set verification.
- Split and global reorder controls remain pending; swap here only sets merge
  reading order. No deployment, production database changes, commit or push.

## Admin split of wrongly combined questions — 2026-11-28

- Added cursor-based splitting of one pending draft into two separately numbered
  pending drafts. The admin sees both exact-text previews before saving. Intended
  for separate main questions, not splitting subparts of the same question.
- Server accepts only revision, boundary offset and question numbers. It slices
  saved text without trimming/rewriting; empty fragments, broken surrogate pairs,
  CRLF-interior boundaries, stale/published parents and active processing fail.
  UI converts normalized textarea cursor offsets back to original Windows text.
- Both children and the parent's superseded state are written in one transaction,
  with a revision fence and stable retry identities. Original text/audits remain;
  child lineage, text ranges and original run/version are recorded. No Question
  publication, deletion or student progress mutation occurs.
- Marks/page ranges remain unknown. Parent source references are preserved but
  explicitly labelled broad, and their highlights are suppressed for split drafts.
  Merging such drafts preserves the broad-reference label. Prior figure decisions
  reopen; part/OR structure requires review rather than guessed reassignment.
- Validation: backend suite 594 passed, 0 failed, 4 optional skips; 18 focused UI
  tests passed, then all four split tests passed including the added CRLF case.
  Final production build succeeded. Transaction tests use mocks; live MongoDB
  rollback/concurrency validation remains a release gate. No push or deployment.

## Offline PDF benchmark and parser validation — 2026-11-29

- Added documents:benchmark CLI for checked PDF manifests, calling the actual
  parser and rule segmentation without database, queue, Cloudinary or AI calls.
  Requires permission basis, reference verifier and matching SHA-256; rejects
  path escape, duplicate identities and existing output directories.
- Preserves local raw artifacts, candidate structure and reference manifest.
  Reports full-text matches (whitespace-only normalization), missing/extra/
  duplicate questions, subpart excerpts, and known marks/pages/OR mismatches.
  Unknown metrics remain null. Parser failures are explicit failed cases.
- Added an authored synthetic PDF generator and docs/document-benchmark-guide.md.
  Actual parser smoke run: one expected/detected/full-text-matching question,
  correct page, no extra question; approximately 118 seconds including startup.
  This is not a real-paper accuracy or production performance measurement.
- Validation: backend suite 601 passed, zero failed, four optional skips. All 16
  Python tests passed with actual Docling model tests enabled, including scanned
  and mixed PDF fixtures. Seven new benchmark tests passed in the backend suite.
- User confirmed no verified corpus is available. Existing downloaded samples
  were not treated as authorized, manually labelled benchmark data. Real-paper
  accuracy remains unmeasured. Docker CLI exists but its desktop Linux engine
  named pipe is unavailable; Redis/Mongo live integration was not performed.
- No production data, credentials, deployment, commit or push. No frontend changes
  in this increment; no unrelated code or legacy endpoints removed.

## Isolated integration runner and compound-block key fix — 2026-12-02

- Resumed from the offline benchmark checkpoint. No verified real-paper corpus
  was supplied, and Docker's desktop Linux engine remains unavailable.
- Added documents:integration with mandatory local-only invocation. It fixes
  endpoints to loopback test ports 27028/6388, uses random database/queue names,
  and never loads .env or accepts application connection URLs. Cleanup checks
  the generated namespace before dropping its database or removing its queue.
- Added disposable Docker Compose replica-set Mongo and Redis services plus
  docs/document-integration-guide.md. Compose config validation passes. The
  runner includes real model/index/transaction/queue checks for staging,
  idempotence, graceful worker recreation, rollback, split/merge, concurrent
  corrections, publication/revocation, and active-batch uniqueness. Parser,
  download and artifact adapters are synthetic; no Cloudinary or AI is called.
- Reviewing the integration fixture revealed a real candidate-key collision:
  distinct questions sharing a compound parser block hashed the same source
  IDs. Keys now include candidate number/order as well as source IDs. Existing
  records are untouched. Both ambiguous drafts remain pending with warnings.
  Regression verifies distinct deterministic keys without automatic publication.
- Validation: backend suite 605 passed, zero failed, four optional skips. Runner
  syntax, isolation/opt-in unit tests and compose configuration pass. An actual
  invocation exited nonzero with passed=false at connect_local_mongo, as expected
  with no local service. This is NOT a successful live integration run. Hard
  crashes, service outages, deployed worker image, real storage and real-paper
  accuracy remain separate release gates. No frontend change or build required.
- No production changes, migrations, commit, deployment or push. Start Docker's
  Linux engine and follow the local integration guide to execute the pending gate.

## Admin question-bank ordering — 2026-12-02

- Added Order published questions inside the admin extraction/review panel. Admin
  can move records up/down, save, or explicitly discard and reload. This orders
  persisted Question records for one paper, including retained/hidden records;
  it does not reorder pending candidate drafts or change record visibility.
- Admin-only GET/PUT endpoints return bounded excerpts and require the complete
  list of original IDs/sequences plus a paper-level revision. Duplicate IDs,
  incomplete/stale lists, active extraction and more than 500 records are rejected.
- Transaction writes sequence only on Question records, and records before/after
  IDs, actor and timestamp on Paper. Paper revision fences serialize order saves
  and conflict with concurrent approval updates; each question has a sequence
  fence. Question numbers, content, keys and student attempts are not rewritten.
  New approvals still append using the existing publication sequence rule.
- Added real-database ordering/stale-revision assertions to the isolated local
  integration runner. These remain unexecuted until local test services run.
- Backend suite: 611 passed, zero failed, four optional skips. 22 focused UI tests
  passed. Browser/build verification is recorded below after completion.
- No deployment, production database mutation, commit or push.
Final validation: production build succeeded in .cache/question-order-verified-build
(the stalled initial build was stopped and retried outside the sandbox). Synthetic
Playwright checks passed at 1440px/390px: move, save and reload preserve the proposed
order, with no horizontal overflow or browser JS errors. Existing PDF preview,
figure review, merge and split flows also passed. Screenshots visually inspected.
Live MongoDB ordering/concurrency verification is still pending, not claimed here.

## Complete source-PDF navigation for figure review — 2026-12-02

- Added previous/next controls, actual page count and keyboard-submit page entry
  to the admin source preview. Admins can inspect unreferenced/middle pages instead
  of relying only on a candidate's first/last source page. Out-of-range and
  fractional inputs leave the current page unchanged with an explicit error.
- Navigation reuses the already authorized PDF blob, updates the separate-tab
  link, and synchronizes with parent source-page state so View question in PDF
  returns to that candidate after manual browsing. A bad stored source page can
  be corrected using the navigation controls. Existing permission checks remain.
- This is figure-review navigation only: no diagram crop/attachment or new
  student-facing figure delivery is implemented by this increment.
- Resumed after the previous build approval review hit an account usage limit.
  Retry was approved. Two tests originally clicked before page-count readiness;
  they now wait for that documented UI state. All 10 focused tests passed.
- Production build succeeded in .cache/pdf-navigation-client-build. Playwright
  checks passed at 1440px/390px, exercising next/previous boundaries, invalid
  page rejection, Enter-to-jump, candidate-source return, one fetch across page
  changes, rendering/highlights, and existing review operations. No JS errors or
  horizontal overflow. Both source-preview screenshots were inspected.
- No backend behavior changed; no production changes, commit, push or deployment.
  Real-paper accuracy and live infrastructure gates remain pending.

## Figure source-region review evidence — 2026-12-02

- Added one replaceable source-region reference per pending candidate, recording
  page, normalized displayed-page rectangle, caption, SHA-256, actor and time.
  Prior references remain in audit history. No image bytes or public image URL
  are stored by this step. Original PDF/source text is not modified.
- Source preview exposes the downloaded PDF hash through an admin-only response
  header. Saving re-downloads via the existing guarded downloader and verifies
  the hash, current display permission and candidate revision. Invalid regions,
  stale/published candidates and replaced source bytes are rejected.
- Admin can adjust percentage bounds while viewing an outlined region on the
  rendered page. Controls require a known PDF identity and valid page/rectangle.
  Saved references are restored only on the matching page and PDF hash; others
  show a mismatch notice. Empty optional model fields are not phantom regions.
- Saving explicitly sets figure review to missing and records both decisions.
  A source location is not a student-ready attachment. Existing publication gates
  remain active. This is one review reference, not multi-image attachment,
  server-rendered crop storage, student figure delivery or visual verification.
  Server validates page range 1–300; actual page availability is checked by the
  viewer. The reference alone is not proof of figure completeness.
- Backend regression: 617 passed, zero failed, four optional skips. Twenty focused
  UI tests passed. Final production client build passed. Local Playwright checks
  passed at 1440px and 390px with synthetic API/PDF fixtures: region overlay
  alignment, save/reopen persistence, missing-figure publication block and no
  horizontal overflow or browser errors. Both screenshots were visually inspected.
  These fixture checks do not verify live MongoDB, storage or production APIs.
- No live service/data mutation, deployment, commit or push. PDF storage, real-paper
  accuracy and live database/queue release gates remain unverified.

## Server verification of figure-source pages — 2026-12-02

- Next prerequisite before crop generation: verify a selected physical page on
  the server, using the exact downloaded bytes after SHA-256 verification.
- Reuses pdf-parse, with a 30 MB source limit and 1–300 page range. Unreadable
  PDFs and nonexistent pages return 422 before candidate/audit mutation.
  Parser resources are released after inspection. No new dependency, Python
  service, OCR, AI, persisted image or student-facing endpoint is introduced.
- Eleven focused tests passed, including real synthetic-PDF parsing, missing
  pages, corrupt bytes, input limits, resource cleanup and unchanged drafts
  on validation failure. Full backend regression: 622 passed, zero failed, four
  skipped. Initial sandbox run denied local HTTP connections; rerun with loopback
  access passed. No frontend changes; no frontend rebuild required.
- This closes the previous browser-only page-existence check. It does not verify
  the selected diagram's completeness or implement cropped-image attachments.
- No production data changes, deployment, commit or push. Live infrastructure
  and manually verified real-paper accuracy checks remain pending.

## Saved figure crop preview — 2026-12-03

- Admin source viewer now displays a cropped preview of the saved figure region.
  It copies pixels from the authorized PDF.js canvas, with no additional request,
  storage write, image export or publication change. Source highlight overlays
  are separate DOM elements and are not included in the crop.
- Preview requires a matching PDF SHA-256, physical page and supported normalized
  coordinate space. Changing the page/source hides stale previews; changing the
  saved region redraws it. Invalid rectangles fail visibly and release pixels.
- Pixel bounds round outward to preserve edge pixels and are bounded by the
  existing 1600px page renderer. This is a review-resolution preview, not a
  production attachment or evidence that every label is readable.
- Twelve focused UI tests and the production client build passed. Local synthetic
  Playwright checks passed at 1440px and 390px: crop pixels match the exact source
  rectangle, saved previews survive reopening, hide on other pages and return
  on the saved page. Existing admin review flows passed with no browser errors.
  Desktop/mobile screenshots were visually inspected. No backend code changed.
- Persisted image attachments, student delivery, live infrastructure and
  manually verified real-paper accuracy remain pending. No commit/push/deploy.

## Private server-generated figure images — 2026-12-03

- Admins can generate/regenerate a private figure image from a saved region.
  The request accepts only the candidate revision; no browser image bytes, URLs
  or storage identifiers are trusted. Backend checks source SHA-256 and current
  original-display, extraction and storage permissions, including after rendering.
- A fixed Node subprocess renders only the selected physical page and crops it
  using the displayed-page coordinates. It has a 30-second timeout, a 256 MB JS
  heap setting (not an OS/native memory limit), a 1600px maximum page dimension,
  30 MB input and 10 MB output limits, and one active render per API process.
  Temporary files are removed. No AI/network credentials are passed to the child.
- Declared the already installed/locked @napi-rs/canvas 0.1.80 as a direct server
  dependency. Offline npm metadata was unavailable; package and lock root entries
  were updated to match the existing resolved package without downloading it.
- PNGs use unique authenticated raw Cloudinary IDs, with privacy verification,
  image/source hashes, geometry and actor/time metadata. Candidate saves use a
  revision guard and append audit history. Definite stale writes clean their new
  image; ambiguous database acknowledgements retain it to avoid broken references.
  Upload failures/ambiguous writes can leave private orphans; retention/recovery
  for this new namespace remains required before production enablement. Old
  regenerated images remain referenced in admin audit history.
- Stored images do not yet flow to published Question records or student image
  delivery. Both API and UI block resolving/publishing a candidate with a stored
  image until that integration is implemented. No public image URL is retained.
- Backend regression: 629 passed, zero failed, four skips. Ten focused UI tests
  passed. Real local renderer tests verified crop dimensions/red pixels for
  normal and rotated synthetic PDFs, corrupt PDFs and nonexistent pages.
  Cloudinary/Mongo writes are mocked, not live-service verification.
- Production client build passed. Local Playwright fixtures passed at 1440px
  and 390px for generation, saved-state feedback, regeneration control and
  blocked resolution/publication, with no JS errors or horizontal overflow.
  Both screenshots were inspected. A subsequent cleanup correction uses the
  returned resource type only for this newly allocated ID; all five attachment
  service tests passed again, including a public-image privacy mismatch.
- No production requests, commit, push or deployment.

## Authenticated stored-figure review — 2026-12-03

- Added admin-only GET figure-attachment with required candidate revision. The
  backend validates the asset's owned namespace/authenticated raw type, current
  region identity and storage/display permissions before downloading. Signed
  Cloudinary URLs remain server-side; redirects are disabled, download size/time
  are bounded and only HTTPS res.cloudinary.com delivery is supported currently.
- Returned PNG bytes must match recorded length, SHA-256 and dimensions. Current
  permission and candidate revision are checked again before returning private,
  no-store PNG bytes with nosniff. A changed region requires regeneration.
  This verifies the stored artifact against its recorded snapshot, not whether
  a separately replaced original PDF still matches that snapshot.
- Admin View stored image loads on demand using auth headers and a blob URL.
  Hide/unmount/retry releases image URLs and aborts obsolete requests. Errors
  offer retry; generation and publication behavior is unchanged.
- Focused tests passed: three backend integrity/permission tests and six UI tests.
  Full backend regression passed: 632 passed, four skipped, zero failures.
  Production client build passed. Playwright synthetic fixtures at 1440px/390px
  verified stored-PNG decoding, hide behavior, revision parameter and unchanged
  publication gates without horizontal overflow or browser errors. Screenshots
  were inspected. Storage retrieval was mocked; live Cloudinary is unverified.
- Student delivery/publication, image retention/recovery, live Cloudinary/Mongo
  verification and real-paper accuracy remain pending. No push/deploy/live writes.

## Explicit stored-image confirmation — 2026-12-03

- Before publication integration, added an admin confirmation step for the actual
  stored PNG. The UI requires a loaded image, explicit completeness checkbox and
  review note. Backend rechecks image integrity/current permissions through the
  private retrieval service and persists actor/time/note with a revision fence.
- Approval fingerprints bind the image hash/ID/caption, source hash, saved page,
  rectangle/caption and question payload. Changed content or regenerated assets
  invalidate prior confirmation. Candidate listing computes figureApprovalCurrent
  from current fields; it does not trust a client-provided approval flag.
- Confirmation remains distinct from question publication. Existing image-bearing
  publication blocks remain until student/practice/mock delivery is implemented.
  This increment does not complete the student-delivery task.
- Three focused backend tests and seven UI tests passed. Full backend suite:
  635 passed, zero failed, four skipped. Production build passed. Desktop/mobile
  Playwright fixtures verified disabled confirmation before input, confirmation
  submission, feedback and retained publication blocking, with no overflow or
  browser errors. Screenshots were inspected. All remote image reads are mocked;
  live storage and real-paper correctness are not established by these checks.
- No production changes, commit, push or deployment.
