# Local document integration checks

This is an explicit local test runner, not a production diagnostic or deployment.
It never loads `.env`, never accepts connection URLs, and uses only MongoDB on
127.0.0.1:27028 and Redis on 127.0.0.1:6388. Do not put tunnels to remote services
on these test ports. Each run generates a random database and queue namespace.
Cleanup drops only that generated database and removes only that generated queue.
It never drops the application database or flushes Redis. Failed cleanup is reported.

Start Docker Desktop's Linux engine, then from the repository root:

```powershell
docker compose -f document-engine/compose.integration.yml up -d --wait
npm.cmd run documents:integration --prefix server
docker compose -f document-engine/compose.integration.yml down
```

The compose project exposes unauthenticated disposable services on loopback only.
Mongo initializes a single-node replica set to support transactions. It uses
temporary container storage; Redis persistence is disabled. Do not use this
configuration for the website. Container images must be available locally or
downloaded by Docker. Stop these test services after use.

The runner uses real Mongoose models/services, real MongoDB transactions/indexes,
and real BullMQ producers/consumers. It checks:

- Candidate staging after queue delivery, with no automatic publication.
- Duplicate-delivery handling without a second parse.
- Pending delivery after a graceful worker close/recreation.
- Transaction rollback and split/merge history/retry identity.
- Concurrent corrections: exactly one revision wins.
- Approval retry and permission revocation on real model reads.
- Unique index enforcement for the active document batch.

PDF downloading, parsing and artifact storage are injected synthetic adapters.
The offline PDF benchmark independently exercises the actual parser. This runner
does not test Cloudinary, AI providers, hard process termination, service outages,
Redis persistence across service restarts, or the deployed worker container.
Those are separate release gates. A passing run applies only to the listed checks.

The JSON result reports `passed`, successful checks, the first failed stage, and
whether cleanup failed. It does not print credentials, raw database errors or
question contents. On a non-zero exit, fix the reported stage and repeat with a
fresh generated namespace; do not reinterpret partial progress as a pass.

As of 2026-12-02, the local Docker engine is unavailable. The runner has been
syntax checked and its opt-in/isolation guards unit tested; its live integration
checks have not yet passed in this environment.
