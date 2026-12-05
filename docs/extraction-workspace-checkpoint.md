# Extraction workspace checkpoint — 4 December 2026

Read-only database verification returned 130 papers and 18 papers with 110 pending extraction drafts. Exact affected paper IDs, subjects and counts are in `review-backlog-dry-run.json`. No production archive/reset has run.

The workspace opens on Ready for Review. Opening a paper's review also opens its original PDF when display authorization exists. Editing, adding missing questions, diagram cropping, accepting and removing drafts remain in that review. Completed Papers requires zero pending drafts and the persisted complete status; Accepted Questions retains published questions separately. A failed list request now shows its error instead of claiming there are no papers. HTTP 404 identifies an outdated/misconfigured backend; 401/403 identifies an admin session/access failure.

Internal extraction uses the effective `allowInternalExtraction` decision: approved papers with unset extraction permissions are eligible, recorded extraction authorizations are reused, and explicit false values/expired authorizations remain denied. Artifact storage still requires `allowStorage`. External AI now separately requires `allowExternalAi`; no existing copyright, storage, display or publication grant is automatically broadened. Existing false values are not rewritten because their origin cannot reliably distinguish defaults from intentional denials.

Admin archive preview includes exact draft IDs and revisions. Applying a changed preview is rejected. Archived drafts retain payload, figures and audit history and can be restored; published questions and source PDFs are not deleted. Reset papers without published questions return to Not Extracted with Needs re-extraction. The production reset still requires explicit approval.

Verification: real isolated MongoDB transaction test passed archive, zero active pending drafts, source retention, idempotent reset, recoverability and subject-count checks. Permission/worker tests passed (10); admin access and final review completion tests passed (2); workspace/manual-review UI tests passed (6). Real workspace/database query passed read-only. The configured primary connection initially refused access; using the application's standard connection fallback succeeded. The precise failing request from the user's screenshot was not captured, so no specific HTTP failure cause is claimed for that screenshot.

Restart the updated local backend and frontend to use the new route and review interface. No deployment was performed.
