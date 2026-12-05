# Paper authorization automation

Student contribution uploads require an explicit sharing declaration. External AI proofreading consent is optional and separate. The server records declaration version, user, date and capabilities; it does not trust client-supplied grants. Contribution approval copies the declaration and establishes storage, extraction, source display, publication and practice grants. Question acceptance remains mandatory and existing publication checks remain enabled.

## Existing papers

`server/scripts/migrate-paper-permissions.js` defaults to dry run. It does not load `.env`. Set `PAPER_PERMISSION_MIGRATION_URI` explicitly to the intended database. Run `node server/scripts/migrate-paper-permissions.js` and review the JSON inventory. `--apply` writes eligible grants only. Repeated runs make no additional grants. Never run against production without approval.

Where records lack authorization, `PAPER_PERMISSION_EVIDENCE_FILE` may point to an admin-prepared JSON mapping paper IDs to documented authorization records: version 1, recordedBy, recordedAt, evidence (the real institutional approval reference), capabilities, optional expiresAt, restricted, externalAi. Capability names: allowStorage, allowExtraction, allowInternalExtraction, allowOriginalDisplay, allowQuestionPublication, allowDerivedPractice. Do not invent evidence. Ordinary paper approval alone is not sufficient evidence. The inventory reports skipped records and reasons.

Recorded false permissions, restricted/expired authorization and unapproved papers are not overridden. External AI is never inferred from publication authorization. The migration changes no questions, PDFs or publication decisions.

## Local verification

Eligibility unit tests and real isolated MongoDB tests verified upload declaration persistence, approval grants, separate AI authorization, dry-run/apply/repeat migration, missing authorization and explicit denials. No production inventory or writes were performed. HTTP upload-to-worker-to-publication browser testing has not yet been performed for this change.
