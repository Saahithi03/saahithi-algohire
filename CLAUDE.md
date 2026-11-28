# CLAUDE.md — SkillPass (Phase 1)

## Context
Take-home assignment: **SkillPass**, a certificate issuance and verification platform for a fictional
state skills programme. Training centres upload batches, officers approve them, certificates are
issued to candidates, and anyone (public or partner API) can verify them.

**Evaluation priority (in order):** architecture → correctness under concurrency/duplicates/failure →
requirements thinking → tests → code quality → operability → AI usage → self-awareness.
UI look and feature count are NOT scored. **Depth beats breadth.**

**Phase 1 budget: ~2.5 hours.** Build one thin vertical slice that genuinely works and is proven by
tests. Everything else is documented, not built.

## Stack (mandatory)
- Backend: Node.js + Express + TypeScript
- DB: PostgreSQL + **Drizzle** with real migrations
- Cache / rate limit / broker: **Redis** (Redis Streams as the message broker)
- Validation: Zod
- Tests: Vitest + Supertest, run against the Compose stack
- Frontend: React + Vite — out of scope for Phase 1 (minimal or none)
- Everything runs via `docker compose up` (single command)

**Why Redis Streams:** Redis is already required; Streams give consumer groups, acks and
redelivery (XREADGROUP / XACK / XAUTOCLAIM) without running a separate broker. Trade-off: weaker
durability than Kafka. Document it in the README.

## Architecture
```
issuance-service ──(outbox → relay)──▶ Redis Stream "events" ──▶ verification-service (read model)
     │ Postgres schema: issuance                                  │ Postgres schema: verification
     │                                                            └─ public + partner verify APIs
     └────────────────────────────────────────────────────────▶ notification-service (Feature 8)
                                                                   └─ fake-providers (WhatsApp/SMS)
```
- Each service owns its data (separate schemas or databases). **No cross-service DB reads.**
- Services communicate only through events.
- Verification must keep answering when issuance is down. It reads only its own projection.

## Non-negotiable engineering rules
1. **Transactional outbox:** a state change and its events are written in the same DB transaction.
   A relay publishes the outbox rows to the stream and marks them published.
2. **Idempotent consumers:** every consumer records `event_id` in `processed_events` (unique) in the
   same transaction as its side effect. Duplicates are no-ops. Use per-aggregate `version` so stale
   or out-of-order events are ignored.
3. **Optimistic locking** on batch state transitions: `UPDATE ... WHERE id=$1 AND version=$2`.
4. **DB constraints enforce invariants**, not just app code:
   - unique `certificate_number`
   - partial unique index: one `VALID` certificate per `(candidate_id, course_id)`
   - unique `(batch_id, officer_id)` on approvals
5. **Every decision is traceable:** actor_id, role, timestamp, rule_version_id, reason.
6. **Role + step check** on every action. Nobody acts at a step that isn't theirs.
7. **No personal data on public verification.** Return a minimal payload only.
8. Propagate a `correlation_id` (request → outbox → event → consumer) and log it in structured JSON.
9. Every event has: `event_id`, `type`, `aggregate_id`, `aggregate_version`, `occurred_at`,
   `correlation_id`, `payload`.

## Build order (implement strictly in this order)

### Feature 0 — Skeleton (15 min)
- Monorepo: `services/issuance`, `services/verification`, `packages/shared` (event types, Zod schemas).
- Dockerfiles + `docker-compose.yml` (postgres, redis, issuance, verification).
- Drizzle migrations run on startup. Seed script with demo courses, centres, officers, API key.
- Auth stub: `X-User-Id` / `X-Role` headers (documented as a stand-in for real auth).

### Feature 1 — Versioned course rules + qualification (20 min) · Moment 2
- `course_rule_versions` (course_id, version, min_attendance, min_marks, practical_required, effective_from).
- Rules are data. Changing a rule inserts a new version and never updates an old one.
- A batch locks to the current rule version at submission.
- `evaluate(candidate, rule)` is a pure function that returns `{ qualified, reasons[] }`.
  Store `rule_version_id` + reasons per candidate.
- **Tests:** a pass-mark change leaves decided batches on the old version; new batches use the new
  version; reasons are correct.

### Feature 2 — All-or-nothing batch upload (10 min) · Moment 1
- `POST /batches/:id/candidates` with CSV/JSON rows. Validate **all** rows with Zod first.
- Any invalid row → 422 with `[{ row, field, message }]` and **nothing saved**.
- Valid → insert all rows in one transaction.
- **Test:** a file with 2 bad rows returns both errors, and the DB row count is unchanged.

### Feature 3 — Approval state machine with optimistic locking (20 min) · Moment 3
- States: `DRAFT → SUBMITTED → DISTRICT_REVIEW → STATE_REVIEW → APPROVED`,
  plus `REJECTED` and `SENT_BACK` (centre fixes and resubmits).
- District step needs **2 distinct officers** (unique `(batch_id, officer_id)`).
- Reject / send back require a reason.
- **Tests:** two concurrent approvals (`Promise.all`) → batch advances exactly once;
  the same officer can't approve twice; the wrong role or step → 403.

### Feature 4 — Certificate issuance via outbox + idempotent consumer (25 min) · Moments 5, 6
- On final approval, in one transaction: create a certificate for each qualified candidate
  (deterministic number, e.g. derived from batch + candidate) and write `CertificateIssued`
  outbox events.
- Relay publishes to the stream. The verification consumer projects into `verification.certificates`.
- **Tests:**
  - the same event delivered twice → one row
  - kill the consumer mid-batch and restart → no gaps, no duplicates
  - stop issuance → verification still answers correctly

### Feature 5 — Verification + bulk partner API + rate limiting (15 min) · Moment 10
- `GET /verify/:number` is public with no auth and a minimal payload:
  status, course, issue date, masked name.
- `POST /partner/verify` takes an API key (stored hashed) and up to 1,000 numbers, and returns a
  result for every number, including `NOT_FOUND`.
- Per-key token bucket in Redis (Lua script for atomicity) → 429 with `Retry-After`.
- **Tests:** 1,000 numbers → 1,000 results; over the limit → 429; one partner's limit doesn't
  affect another.

### Feature 6 — Cancellation (5 min) · Moment 7 (partial)
- `POST /certificates/:id/cancel` is state office only and requires a reason.
- Emits `CertificateCancelled`. The projection updates and verification shows `CANCELLED`.
- **Test:** cancel → verify returns `CANCELLED`, never `VALID`.

### Feature 7 — Rebuild read model from events (10 min) · Moment 11
- Script `rebuild-verification`: truncate the projection, replay the event log from the start,
  reproject.
- **Test:** snapshot verify answers → rebuild → identical answers.

### Feature 8 — Certificate delivery: WhatsApp → SMS fallback (30 min) · Moment 4  ← LAST FEATURE
- **fake-providers** service: WhatsApp and SMS stand-ins with env-configurable failure rate,
  latency, timeouts, and "accepted but never delivered". Delivery reports arrive later via callback.
- **notification-service** consumes `CertificateIssued`:
  - `deliveries` table, unique `certificate_id`: channel, attempts, status, provider_message_id
  - WhatsApp with exponential backoff → switch to SMS after N failures or a delivery-report timeout
  - pass `certificate_id` as the provider idempotency key, so retries never double-send
  - never blocks the approval request
- **Tests:**
  - WhatsApp at 70% failure → all 75 candidates `DELIVERED`, exactly one successful send each,
    some by SMS
  - kill the consumer mid-run and restart → still no duplicate sends

## Out of scope for Phase 1 (document only, one line each on how it would be built)
PDF generation + QR codes, correction requests (replace + `replaced_by` pointer), officer leave
hand-over + SLA escalation, quality team review, signed partner webhooks with retries
(HMAC-SHA256 over timestamp + body), real-time UI (SSE), real auth (JWT), full DEPLOYMENT.md,
full OpenAPI spec.

## Wrap-up docs (last 15 min)
- **README.md**, in this order:
  1. Requirements note + assumptions where the brief was unclear (quorum = 2 officers,
     "big batch" threshold, what public verification shows)
  2. Mermaid architecture diagram (built vs planned clearly marked)
  3. Service boundaries + event catalogue
  4. Key decisions with reasons (Redis Streams, outbox, optimistic locking, separate verification DB)
  5. Setup guide: fresh clone → `docker compose up` → seed → `npm test`; how to stop a service and
     watch the rest cope
  6. AI usage: where AI was used, how its output was checked (tests)
  7. Known bugs, limitations, next steps (be honest)
- **DEPLOYMENT.md:** one-page outline only.

## Working conventions
- Small, meaningful commits, one per feature (e.g. `feat(issuance): optimistic locking on approvals`).
- No feature is done until its tests pass in the Compose stack.
- Prefer DB constraints + transactions over in-memory locks.
- Don't add tools or services that aren't justified. Every component must have a "why" in the README.
- If time runs short, drop a feature cleanly and record it under limitations. Never leave
  half-working code.
