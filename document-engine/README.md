# Current checkpoint — 3 December 2026

Read the [current implementation and setup report](../docs/document-intelligence-release.md) first. Queue integration, staging, reviewed figure publication, student delivery and retention are now implemented locally. See the [actual-paper verification and repair report](../docs/document-intelligence-live-verification.md) for real private Cloudinary, MongoDB/Redis, OCR and browser results. Production deployment remains separate. The entries below are a historical work log; statements about unfinished components reflect their date, not the current implementation.

---

# Private document engine (in development)

This directory is part of PaperStack, not a public web service. Run Python only
inside the future dedicated worker. No HTTP parser endpoint is exposed.

## Implemented locally

PDF preflight with actual header, size, encryption, page-count and dimensions
checks; per-page native-text/image classification; strict Pydantic output.
Routing thresholds are heuristics, not measured confidence scores. Nested image
objects are flagged because preflight does not decode them. An isolated worker
timeout and memory limit are still required for malicious compressed streams.

From the repository root (PowerShell):

```powershell
python -m venv .cache/document-engine-venv
.cache/document-engine-venv/Scripts/python.exe -m pip install -r document-engine/requirements-preflight.txt
Set-Location document-engine
../.cache/document-engine-venv/Scripts/python.exe -m unittest discover -s tests -v
```

Docling conversion, selective RapidOCR, normalized blocks, raw JSON artifacts,
pinned local models and a Node parsing adapter are implemented. Production
object-storage integration, queue integration and real academic-PDF benchmarks
remain pending. Do not enable this as the production extraction path yet.

## Node → Python preflight integration

`server/services/documentParserService.js` now invokes `python -m app.cli` with
fixed arguments and no shell. It validates the result with Zod, applies input,
page, output and timeout limits, hides the process window on Windows, and removes
the temporary PDF/result directory on success or failure. It is not yet invoked
by the production queue. A process deadline is not an OS memory limit: container
memory limits are still required when deploying the future OCR worker.

Configure `DOCUMENT_PYTHON` with an absolute interpreter path. Run its integration
tests from the repository root:

```powershell
$env:DOCUMENT_PYTHON='D:\PaperStack\.cache\document-engine-venv\Scripts\python.exe'
Set-Location server
node --test services/documentParserService.test.js
```

Without `DOCUMENT_PYTHON`, real Python integration tests are explicitly skipped;
schema and input tests still run. No server or client environment file is changed.

## Full parser setup and tests

From the repository root:

```powershell
.cache/document-engine-venv/Scripts/python.exe -m pip install -r document-engine/requirements-parser.txt
Set-Location document-engine
../.cache/document-engine-venv/Scripts/python.exe -m app.provision_models --directory ../.cache/document-models
$env:DOCUMENT_MODELS_DIR='D:\PaperStack\.cache\document-models'
$env:PAPERSTACK_RUN_DOCLING_TESTS='1'
$env:PYTHONDONTWRITEBYTECODE='1'
../.cache/document-engine-venv/Scripts/python.exe -m unittest discover -s tests -v
Set-Location ../server
$env:DOCUMENT_PYTHON='D:\PaperStack\.cache\document-engine-venv\Scripts\python.exe'
node --test services/documentParserService.test.js
```

The model download is an explicit setup step. Inference runs in Hugging Face
offline mode, verifies model checksums, and does not provision missing models.
Change absolute paths for a different checkout. These pins were resolved on
Windows/Python 3.12; Linux worker installation must be checked separately.

`parseDocument(buffer, { documentId, runId, onArtifacts })` is the Node entry
point. `onArtifacts({ directory, files, documentId, runId })` must persist the raw
and normalized JSON files before it resolves. The adapter returns its storage
references as `storedArtifacts` and then cleans the temporary directory. There
is deliberately no default public upload or silent disposal of raw artifacts.

Outputs include `document` (the existing source-block contract), per-block
`provenance`, per-page OCR/method/warning records and the parser version. Files
include `page-001.json`, etc. (unaltered Docling exports) and `normalized.json`.
All outputs require review and have `publishable=false`. Page failures are
explicit and do not discard successfully parsed pages.

Digital pages skip OCR; mixed pages use region OCR; scanned/low-text pages use
full-page OCR. The original is opened once for page separation, then converters
consume single-page PDFs. Original physical page numbers are restored in every
block. Tables retain raw cell structure plus a Markdown rendering. Formula and
figure blocks retain source references and review flags; no generative formula
repair, question paraphrasing or fabricated confidence is performed.

Limits: 30 MB and 100 pages by default, maximum 300 pages; one-page conversion
deadline 90 seconds; Node full-parser deadline five minutes (configurable up to
ten); 25 MB per JSON artifact, 100 MB raw artifact total, 50,000 blocks. Native
and OCR converters use two CPU threads. Production must still enforce container
memory/CPU limits and low worker concurrency. This stage has no public endpoint.

English is the configured OCR language, not a detected language. Mathematical
transcription and non-English scans need manual validation. The real-model tests
use generated PDFs and do not establish accuracy on PaperStack's collection.

Verified on 2026-11-27: 16 Python tests pass with actual local models enabled,
including scanned and mixed PDFs; seven Node parser tests pass, including the
two-page native PDF → Docling → source-block segmentation integration. That test
keeps Q2(i)/Q2(ii) together, checks raw JSON retention and verifies temporary-file
cleanup. `pip check` reports no broken requirements. Docling emits internal
deprecation warnings for some of its compatibility properties; conversion passes.

## Dependency investigation, 2026-11-27

Installed only in the ignored local virtual environment:

- pypdf 7.2.0: BSD-3-Clause, verified from PyPI package metadata.
- Pydantic 2.14.4: MIT, verified from PyPI package metadata.
- Preflight transitive pins, verified from installed distribution metadata:
  annotated-types 0.8.0 (MIT), pydantic-core 2.50.5 (MIT),
  typing-extensions 4.16.0 (PSF-2.0), typing-inspection 0.4.5 (MIT).

Parser dependencies installed in the isolated environment:

- [Docling](https://github.com/docling-project/docling/blob/main/LICENSE): MIT;
  pinned to 2.154.0. The exact layout/table revisions and separate model licences
  are recorded in [DEPENDENCIES.md](DEPENDENCIES.md).
- [RapidOCR](https://github.com/RapidAI/RapidOCR/blob/main/LICENSE): Apache-2.0;
  pinned to 3.10.0. Its [model notice](https://github.com/RapidAI/RapidOCR/blob/main/python/MODEL_LICENSES.md)
  covers registered PaddleOCR model weights under Apache-2.0; fonts and
  dictionaries are separate assets and need their own checks.

Keep upstream copyright, licence and required attribution notices when
redistributing dependencies/models. The resolved metadata inventory is in
`dependency-inventory.json`; platform-specific binary notices must also accompany
a production worker image. No PyMuPDF dependency was introduced.

## Private artifacts and background worker (opt-in)

Set `DOCUMENT_PIPELINE=docling` on both the API and dedicated worker to select
this path. Leave it unset to keep the current extraction path. Do not enable it
on production until the integration gates below pass.

The API records a Mongo extraction run and enqueues only paper/run identifiers
in BullMQ 5.81.6 (MIT). Run the separate worker using
`npm --prefix server run worker:documents`. It needs:

- `REDIS_URL`: a reachable Redis instance suitable for persistent queues (configure
  persistence and no eviction). Producer failures return 503 and retain the PDF.
- `MONGODB_URI` (and optional existing `MONGODB_URI_STANDARD` fallback). Admin
  candidate publication uses transactions and requires a replica set.
- `DOCUMENT_PYTHON`: absolute path to the provisioned Python interpreter.
- `DOCUMENT_MODELS_DIR`: absolute path to hash-verified, pinned model assets.
- The existing Cloudinary credentials and folder configuration.

Do not use the API process to run OCR. Worker concurrency is one; configure
container memory/CPU limits separately. Three attempts with exponential backoff
handle transient failures; invalid documents fail without automatic retries.
Mongo leases and stable queue IDs protect against duplicate processing. A terminal
queue/Mongo state mismatch is marked failed for an explicit admin retry. Recovery
runs every 30 seconds; each retry retains separate extraction-run evidence.

Before enqueue, an admin must record permissions using
`PUT /api/admin/question-candidates/paper/:id/permissions`, with all five boolean
fields (`allowStorage`, `allowExtraction`, `allowOriginalDisplay`,
`allowQuestionPublication`, `allowDerivedPractice`), `permissionSource` and
`permissionExpiresAt` (ISO timestamp or null). No grants are inferred for existing
papers. Storage/extraction grants are checked on enqueue and worker start.
Publishing new-engine candidates requires both publication and derived-practice
grants because existing practice tools consume the same question bank. This is
an opt-in pipeline gate, not retroactive permission enforcement on legacy routes.
The admin candidate-review panel includes a permissions editor. Read-time
revocation for linked new-engine content is described in the enforcement section below.

Raw page JSON and normalized JSON are uploaded as **authenticated raw** Cloudinary
assets. ExtractionRun stores identifiers, byte counts and SHA-256 hashes, never
public delivery URLs. Each reference is persisted before local cleanup. Failed
reference persistence triggers best-effort deletion of that run's new asset;
provider timeouts/cleanup failures can still require orphan reconciliation.
No artifact download endpoint is exposed yet. Original PDF delivery is unchanged.

The worker performs selective OCR, source-block segmentation and candidate staging.
It never publishes Questions. Optional structural AI is described below. Every result requires admin review;
missing regions/formulas remain review flags, not claimed extraction success.

### Validation and remaining release gates

The backend regression run passed 525 tests with zero failures and three skipped.
New unit tests cover private upload options, hashes, artifact cleanup/path checks,
subpart/provenance staging, retries, idempotent delivery, permission expiry, stable
queue IDs, Redis outages and terminal-state recovery. Storage/database/queue calls
are mocked in these tests; real parser tests are described above.

Docker Desktop could not start in this environment (installation registry entry
missing). A real Redis worker lifecycle, Cloudinary account upload, Mongo replica
set transaction and Linux worker image have NOT been verified. No production
services or papers were changed. Complete these gates before rollout, followed by
rotated/cropped source-region support, real-paper AI evaluation, artifact retention
and the authorized real-PDF benchmark. The opt-in document pipeline now uses the
durable batch coordinator described below; legacy batches remain process-local.

The npm audit on 2026-11-27 reports 11 backend advisories (5 high, 6 moderate);
none names BullMQ. Existing dependency remediation requires a separate compatibility
review; no forced dependency upgrades were applied.

## Optional AI structure assistance

Set `DOCUMENT_STRUCTURE_AI_ENABLED=true` on the worker and API only after testing.
It is disabled by default. The queued job must also have the admin `allowAi`
choice enabled. The existing QUESTION_EXTRACTION_TEXT provider/model routing is
reused; no new AI provider or credential configuration is introduced.

Only ambiguous rule results enter this stage. Embedded PDF text is sent as
untrusted source data to the configured provider; the original PDF, artifact URLs,
credentials and document owner details are not included. This is an external AI
processing path when enabled; apply it only to papers authorized for that use.

The provider may return main-question IDs, source block IDs, subpart relationships
and OR links. It cannot return replacement wording, marks, answers or confidence.
All substantive blocks (including empty figures) must appear exactly once across
main questions in source order. Invalid IDs, omissions, duplicates, invalid
hierarchies and unknown OR targets cause fallback to the original rule result.
Accepted text is reconstructed only from immutable source blocks. Admin review
is always required; semantic boundaries can still be wrong despite valid IDs.

Limits: 250 blocks, 60,000 serialized source characters, 10,000 output tokens,
200,000 response characters, 30 seconds total provider deadline, no retry rounds.
The existing provider router may try its configured fallback within that deadline.
Oversized documents stay with rules/manual review; chunked AI is not implemented.
No real provider request was made during this increment's mocked-provider tests.

Extraction results and run validation summaries record whether AI was attempted
and accepted, a reason, structure version and source hash. Raw provider output
and prompts are not saved in these records. Production enablement, cost/latency
measurement and real-paper boundary accuracy testing remain release gates.

## Admin cancellation

Admin Question Extraction exposes Cancel processing for active V1 jobs only.
POST /api/admin/question-candidates/paper/:id/cancel requires the displayed jobId
and admin authentication. MongoDB atomically marks that exact job cancelled and
changes its lease token; no Redis connection is required for the request.
Internally it uses terminal status failed with stage cancelled and error code
DOCUMENT_CANCELLED for compatibility with existing polling and status filters.
The admin identity is stored on the paper/run. A later explicit retry gets a new
job ID; old workers cannot update that new job.

Queued deliveries skip the saved cancellation marker. Active workers check their
lease at stage boundaries and every five seconds; loss of the lease aborts the
Python parser and cleans up its temporary directory. Already-started download,
provider or artifact-upload calls may finish before the next boundary. Stored
artifacts from completed steps are retained for audit; future retention cleanup
is separate work. Cancellation never deletes the original PDF or published bank.

A cancellation racing the final candidate save is rejected once stage saving is
claimed. This avoids a half-cancelled candidate write. The admin sees a 409 and
must refresh the finished status. Cancellation cannot undo completed work.
Run bookkeeping after the authoritative Paper change may need a repeated cancel
request if the database fails between those writes; repeating the same request
is supported. Redis may retain the skipped job until its normal retention expiry.

Cancellation tests include race guards, idempotency, stale/legacy jobs, HTTP role
denial, worker skip/checkpoints, real Python abort and UI success/error handling.
A real Redis worker interruption test remains pending with local services absent.

## Private artifact retention (operator CLI, never scheduled automatically)

Default operation is read-only. From the repository root, produce a new plan:

```powershell
npm --prefix server run documents:retention -- --days 90 --limit 50 --output .cache/retention-plan.json
```

The output file must not already exist. Review its exact asset identifiers. To
execute that specific plan within 24 hours, an operator explicitly runs:

```powershell
npm --prefix server run documents:retention -- --apply --plan .cache/retention-plan.json --actor admin-name
```

These are operating instructions, not actions performed during implementation.
Apply deletes private JSON artifacts; it is intentionally an explicit destructive
operation. Keep plans private because they contain storage identifiers. No HTTP
endpoint, cron schedule or default automatic deletion was introduced.

Eligibility is deliberately narrow: V1 failed runs older than the requested
retention period (default 90 days, minimum 30), with an existing paper, no candidate
of any review status, no published Question reference, and no active/current paper
job/result reference. Missing papers, current failures and review evidence are
skipped. This may retain more data than desired; it must not guess what is safe.
Only bounded batches (maximum 100 runs) are inspected per plan. Protected old runs
can occupy the batch; the tool does not claim an exhaustive storage inventory.

Only raw/authenticated normalized.json and page-NNN.json keys in the exact
configured folder/paper/run namespace are eligible. Source PDFs, public uploads
and other namespaces cannot pass the identifier validation. Apply checks manifest
fingerprints, rechecks protection before each asset, and uses a per-run lease to
avoid concurrent cleanup. Storage success or 'not found' is recorded as deletedAt;
manifest hashes and run history remain in MongoDB. No database documents are deleted.

Provider or recording failures stop that run, return a failure result and leave
other evidence intact. Generate a fresh plan after partial progress. If deletion
succeeded but its database write failed, the next confirmed 'not found' response
can finish the audit record. Apply exits nonzero if any run fails. Expired leases
allow recovery after an operator process crashes.

Account-wide orphan discovery, retention of reviewed/published evidence, policy
exceptions/legal holds and scheduled operation are not implemented. Actual
Cloudinary deletion and Mongo concurrency have NOT been tested against live
services. Unit tests mock these dependencies; no real cleanup has been run.

## Permission-revocation impact report (preparatory, read-only)

Admin Document permissions now offers Check published-content impact. The admin-
only GET /api/admin/question-candidates/paper/:id/permission-impact reports saved
permission state and known links for published V1 candidates: Question records,
currently status-eligible questions, practice sessions, generated mocks, AI answer
caches, solutions and student attempts. Responses are private/no-store and contain
counts, not student identities, question text or answers.

This is a prerequisite to enforcement, NOT revocation enforcement itself. Existing
routes read Question records in different ways; GeneratedMock contains copied
question content, while PracticeSession stores references. Updating only a source
question cannot revoke all those copies safely. The report makes that scope visible
without changing access, removing content or affecting progress.

Coverage is limited to explicit stored question links from published
Document Intelligence V1 candidates. Legacy/manual candidates, unlinked text copies,
browser-held data and semantic derivatives are not exhaustively tracked. Counts
are live reads rather than a transaction snapshot. At most 1000 published candidates
are checked; larger reports show a partial warning. Unsaved permission form edits
are not included. No background expiry job or automatic content withdrawal runs.

Remaining enforcement work: consistent public read/selection guards, copied mock
content handling, cache invalidation, an atomic/audited withdrawal workflow, expiry
reconciliation and preservation of student attempt/rating history. Real MongoDB
integration testing is required before calling that flow complete.

## Read-time permission enforcement (supersedes the preparatory report limitation)

Question reads now require current parent Paper publication AND derived-practice
permission for extraction.version=document-intelligence-v1. Missing grants, deleted
parents and expiry hide those questions on subsequent queries. Legacy/manual
questions with other versions retain their existing behavior. No question/status
rewrite, deletion, student-attempt mutation or rating recalculation is performed.
Regranting valid permission makes otherwise eligible records readable again.

Shared Mongoose guards cover find/findOne (including findById/populate), distinct,
countDocuments and aggregate on Question. They preserve existing filters, including
OR conditions and mandatory first text/search stages. QuestionSolution and
AiAnswerCache reads exclude linked restricted source IDs. Generated-mock evaluation
filters restricted source copies; regeneration's existing Question lookup is guarded.
Practice session loading and new selections go through the guarded Question model.
The question tutor loads question context before its transient answer-cache lookup;
durable semantic/exact cache candidates are guarded at the cache model too.

Permission changes append an actor/timestamp/grant audit entry in the same Paper
update. Expiry checks occur on reads, without a scheduler or cached allow list.
Audit-only internal queries bypass filtering for retention evidence and impact
counts; no request parameter enables that bypass. The bypass option is removed
before issuing MongoDB operations. Permission lookup errors fail closed.

Scope limits: this is not retroactive removal from browser/downloaded copies,
in-flight responses, unlinked derived content or legacy original-PDF access.
Attempt/rating history remains intact and may retain historical feedback. Database
records/caches are retained; blocked cache entries are excluded rather than erased.
Raw collection access and future aggregation lookups/unions must explicitly use
the guard; schema middleware cannot protect queries outside these model paths.

Performance uses current permitted paper IDs and restricted question IDs for linked
content. A compound permission index is declared; it was not created on production.
Production-size query performance and real MongoDB concurrency remain release tests.
Existing mocked regression tests and real Mongoose hook/collection-stub tests do
not establish live database isolation or eliminate already-in-flight response races.

## Durable document batches

With `DOCUMENT_PIPELINE=docling`, the existing admin extraction batch endpoint
persists a `DocumentBatch` before dispatching children. It snapshots at most ten
paper IDs, options, cursor and progress. The partial unique `activeKey` index
allows one active batch; verify this index exists before enabling this feature.
Legacy mode retains its existing in-process coordinator.

API recovery (15 seconds) and worker recovery (30 seconds) advance batches under
renewable 90-second Mongo leases. Coordination does not occupy an OCR worker slot.
Each child stores its batch ID on the Paper before queue dispatch, so recovery can
adopt it if the process exits before recording its job ID in the batch. Completed
or cancelled children are not restarted by that same batch, including force mode.
Transient queue failures remain pending; permission failures become failed child
results. Replaced child IDs are reported for review rather than overwritten.
Completed batch status remains pollable from MongoDB after an API restart.

This covers extraction of already stored papers, not interrupted HTTP uploads:
unsaved files buffered in an upload request still cannot be recovered. The batch
UI keeps the existing polling contract; it does not yet list historical batches.
Validation uses mocked persistence/queue calls, not a live Redis/Mongo failover.
Backend regression: 570 passed, zero failures, four optional tests skipped.
No production indexes, services or records were changed.

## Admin review history

Saved candidates expose their existing audit history in the admin review panel.
Admins can inspect creation, corrections and approval/rejection, including exact
before/after text and changed marks/page fields. Missing records are shown as
unrecorded; the UI does not infer historical actions or restore old versions.
Ten events render initially; older actions can be revealed. The existing candidate
API still returns its audit array, so this is not server-side pagination.
Desktop/mobile synthetic browser checks and the production build passed. The
existing admin authentication boundary is unchanged.

## Missing-figure publication gate

A pending candidate with MISSING_FIGURE or an admin missing-figure flag cannot be
approved. Admins record a written missing/resolved decision inside Question
Extraction; the server checks it as well as the UI. Resolution is appropriate
only after checking the original: no supplied image is required, or all necessary
information is already present. This feature does not add or recover image crops.
Changing a resolved candidate reopens the check. Original warnings remain as
extraction evidence, and decisions and reopenings appear in the review history.
Already-published records are unaffected. Transaction/concurrency behavior still
requires the previously documented live MongoDB integration gate before rollout.

## Admin merge of separated subparts

Use Combine separated subparts in the admin candidate panel to select two pending
candidates from the same paper and extraction run/version. The preview preserves
both full texts in chosen order. Saving creates a new pending candidate, retains
both originals as superseded history, and requires separate review/publication.
Originals cannot subsequently be approved or edited through pending-only actions.

The operation uses a Mongo transaction and revision fences, and a deterministic
operation ID for retry safety. The existing replica-set requirement applies; there
is no non-transactional fallback. Live transaction/concurrency testing remains a
release gate. Source references, run/version and warnings are retained; marks are
left unknown. Structured part/OR assignments remain in the original candidates
for review rather than being silently combined into conflicting labels. Any prior
figure decision must be reviewed on the combined text. This is a two-draft merge,
not split support or global question reordering.

## Admin split of combined main questions

The pending-candidate panel offers Separate wrongly combined questions. Place a
cursor in read-only saved text, preview the two pieces, give distinct question
numbers and save two drafts for review. The server derives both pieces from the
saved text and preserves every character. The original becomes superseded history;
retrying the same operation returns existing children. Mongo transactions and
revision fences apply, with the existing replica-set requirement and no fallback.

Source evidence remains linked to the parent, not guessed into exact child pages.
Marks/page ranges are unset for review; parent-level highlights are suppressed.
Figure checks reopen where applicable. Global ordering and attaching figure crops
remain separate unfinished operations. Live Mongo transaction testing and real-PDF
accuracy benchmarking remain necessary before rollout.

## Offline benchmark runner

See ../docs/document-benchmark-guide.md for the manifest contract and commands.
`npm run documents:benchmark` runs actual parsing/OCR and rule segmentation on
hash-verified local PDFs against independently checked full question text. It
writes private local evidence and reports mismatches rather than auto-publishing.
It does not test infrastructure or AI refinement. On 2026-11-29 the authored
synthetic PDF smoke test passed, as did all 16 Python tests (actual model tests
included). Real-paper benchmarking remains pending because no verified corpus
was available. The local Docker engine was unavailable for integration testing.

## Isolated local infrastructure checks

See ../docs/document-integration-guide.md and compose.integration.yml for the
explicit local-only runner. It uses a disposable replica-set database and a
random queue namespace rather than application URLs. The configuration and
isolation guards are checked, but the live run remains pending: on 2026-12-02,
Docker's engine was unavailable and the runner correctly failed at Mongo connect.
Compound-block candidate keys now include number/order and source block IDs to
avoid duplicate-key collisions when distinct question drafts share a PDF block.
These drafts retain boundary warnings and still require explicit admin review.

## Admin question order

Order published questions lets an admin arrange a paper's persisted question-bank
records with Move up/Move down, then save. It includes retained records without
changing their visibility. It changes only sequence values, not question numbers,
text, answers or student history. Pending candidates remain in the existing review
list; newly approved records append and can subsequently be reordered.

Saving requires the complete list (maximum 500 records), original sequences and
paper order revision. The transaction checks every record and appends a paper
order audit entry. Stale saves fail and leave the proposed client order intact;
use Discard changes and reload to refresh. Replica-set requirements apply. Live
concurrency verification remains in the isolated integration runner release gate.

## Source-page navigation

The admin PDF comparison panel now exposes the actual page count, previous/next
controls and direct page entry. Invalid entries do not change the rendered page.
Navigation uses the same authorized PDF blob; selecting a candidate's source
again returns to its referenced page. Admins can inspect a diagram on a page that
was not referenced by extraction. This does not crop or attach figures to student
questions, and it does not relax original-document display permissions.

## Figure source-region references (admin review only)

Open a pending question's PDF, choose the relevant page and use Mark a figure
region. Adjust Left/Top/Width/Height percentages and provide a caption. The outline
shows the location being recorded on that displayed page. Save records one
replaceable reference, its PDF SHA-256 and audit history; it does not export,
attach or publish an image. A saved reference from another page or PDF version
is not silently displayed as current. A PDF hash mismatch prevents saving.

Saving keeps the missing-figure publication gate active. The source needs an
actual student-ready image attachment before this can address a required diagram;
that pipeline remains unfinished. Do not resolve the warning merely because a
region has been marked. This step does not verify image completeness or propagate
an exact crop into split/merged child questions. Original candidate evidence is
retained through their existing lineage records.

Before saving a region, the backend now parses the exact hash-checked PDF with
the existing pdf-parse dependency and verifies the selected physical page exists.
Unreadable/password-protected files, sources above 30 MB, and sources outside
1–300 pages are rejected. No OCR or AI is invoked. This validates page existence,
not the diagram's content or the visual accuracy of the selected rectangle.

After saving a region, the admin source viewer shows a Saved figure preview below
the rendered PDF page. It copies only the saved rectangle from that page's pixels
(without extraction highlight overlays) when PDF hash, page and coordinate space
match. Review all diagram edges and labels; adjust and save the region again if
needed. This browser-only preview is not stored or attached to student questions,
does not resolve the missing-figure warning, and has the viewer's resolution limit.

Admins can now use Generate private figure image on a pending draft with a saved
region. The backend rechecks its PDF identity and display/storage/extraction
permissions, renders a PNG in an isolated timed subprocess, then stores it as an
authenticated raw Cloudinary asset. Generation adds an audited candidate reference
and keeps publication blocked. Regeneration preserves prior references in audit
history. This is not yet student image delivery: do not treat the local crop
preview as verification of the stored Cloudinary bytes. Live storage verification,
private image retrieval, image retention/recovery and publication integration are
still needed before this path is production-ready.

View stored image now retrieves the actual private PNG through the admin API.
It requires the current draft revision and display/storage permissions, verifies
the stored image hash/size/dimensions, and rejects a region changed since image
generation. Signed Cloudinary links never reach the browser. Hide the preview to
release its local blob URL. This does not mark a figure resolved or permit student
publication; those integrations and live-service verification remain pending.

After the stored PNG loads, an admin can confirm all diagram labels against the
source PDF and add an image review note. Confirmation is recorded against this
exact image/source/region/question version, with a fresh server integrity check.
Edits or regeneration invalidate that confirmation. It is separate from resolving
or publishing the question: student/practice/mock image integration remains pending.
