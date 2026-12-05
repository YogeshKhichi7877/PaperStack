# Simplified question review — 4 December 2026

## Admin workflow

1. Open **Admin → Question extraction** and start extraction. Leave **Automatically proofread questions with AI** enabled.
2. The worker extracts complete main questions and subparts, validates source references, and proofreads the extracted text through the configured extraction AI provider.
3. Open **Review questions**. Pending questions appear first. Read the prepared question, use **Edit question** if necessary, then **Accept and publish** or **Remove question**.
4. For a diagram, choose **Check PDF / add diagram → Crop a diagram**, drag around the diagram including labels, and choose **Crop and attach diagram**. The region is saved and its private image is generated automatically. Inspect and confirm the image before accepting the question.
5. **Add a missing question** is available for manual admin entry. Source evidence, split/merge, ordering and history are secondary tools, hidden from the normal review path.

Removal is an auditable rejection, not deletion of existing published questions. Student users cannot perform these admin operations.

## AI behavior

The new `questionCleanupService` uses the existing `QUESTION_EXTRACTION_TEXT` provider route and model configuration. It corrects obvious grammar, spelling and formatting, without answering questions. The original extracted text is retained in each draft and can be compared when changed. Quantity/operator/subpart-token checks, size limits, response-identity validation and a conservative word-overlap check reject unsafe proposals. These guards reduce risk; they do not prove semantic correctness. Admin approval remains required.

Requests are bounded to eight questions per batch, ten batches and a 90-second cleanup deadline. Oversized or unprocessed questions keep their original text. Provider failures, invalid responses and disabled AI do not discard questions or publish them automatically; the review screen explains that cleanup was not applied.

No new required credentials or database migration. `DOCUMENT_CLEANUP_AI_ENABLED` defaults to enabled; set it to `false` for fully local processing. Existing extraction AI provider credentials and the admin's AI checkbox are used. `DOCUMENT_STRUCTURE_AI_ENABLED` remains the separate optional source-grouping setting. Restart API/worker and rebuild frontend to load the changes. Previously saved drafts are not silently rewritten; only newly extracted drafts pass through cleanup.

## Verification

- Full backend run: 650 passed, four skipped, zero failures. A subsequent targeted run passed 13 cleanup/worker tests, including proofreading before staging and original-text preservation.
- Full frontend run: 126 tests passed across 37 suites. Production build succeeded.
- Live provider test: the configured Gemini extraction route corrected a synthetic `operting system` typo, retained the original and returned a reviewed draft. No production document was sent in this check.
- Local Playwright with isolated API fixtures: actual PDF canvas rendering and drag selection at 1440px and 390px; no horizontal overflow or browser errors. This is UI verification, not a real storage/queue test.
- Seven Python parser/normalizer tests passed. The per-page Docling deadline was raised from 90 to 180 seconds after a previous loaded-machine run returned an empty partial first page; the outer Node deadline remains bounded. Non-success conversion statuses now emit explicit page diagnostics.

## Outstanding environment verification

The latest real Computer Graphics rerun stopped at queue submission: the isolated Redis container was offline, and Docker Desktop returned `Docker Desktop is unable to start`. The test PDF was retained in its private test folder. The new complete upload-to-publication flow and Linux image execution are therefore not certified by this rerun. Earlier successful real runs and later failures are documented in `document-intelligence-live-verification.md`; do not treat them as proof of this final combined version.

No push, deployment, production reprocessing or production data deletion was performed.
