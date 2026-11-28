# SkillPass

Certificate issuance and verification for a (fictional) state skills programme. Training centres
upload batches of candidates, officers approve them, certificates are issued to every qualified
candidate, and anyone can verify a certificate, even while issuance is down.

**Stack:** Node.js · Express · TypeScript · PostgreSQL + Drizzle · Redis Streams · Zod ·
Vitest + Supertest · React + Vite · Docker Compose

## 1. Requirements and assumptions

**Built:** skeleton (Compose, migrations, seed, auth stub, correlation IDs) · versioned course
rules · all-or-nothing CSV/JSON upload · approval state machine with optimistic locking · certificate
issuance via outbox → Redis Stream → idempotent consumer · public verification · minimal React UI.

**Not built yet:** partner bulk API + rate limiting, cancellation, read-model rebuild, WhatsApp/SMS delivery.

**Assumptions where the brief was unclear**

- District quorum = **2 distinct officers**, counted per _review round_ (a resubmitted batch starts fresh).
  So approvals are unique on `(batch_id, review_round, officer_id)`, a deliberate change from `(batch_id, officer_id)`.
- District officers act only on batches from their own district.
- A batch locks to the rule in force at its **first** submission; a sent-back batch keeps it.
- Re-uploading **replaces** the candidate list, so retries are harmless. Max 5,000 rows per upload.
- One **VALID** certificate per person per course. Already-certified candidates are skipped with a note.
- Public verification shows only number, status, course, issue date and a masked name (`A*** K***`).
- Reject is terminal; send back is not. Both require a reason. Meeting a threshold exactly is a pass.

## 2. Architecture

```mermaid
flowchart LR
    U[Browser] --> WEB["web: nginx + React :8080"]
    WEB --> ISS["issuance API :3001<br/>+ outbox relay"]
    WEB --> VER["verification API :3002"]
    ISS --> IDB[("Postgres: issuance")]
    ISS -->|XADD| S[["Redis Stream: events"]]
    S -->|XREADGROUP| C["verification-consumer"]
    C --> VDB[("Postgres: verification")]
    VER --> VDB
    S -.-> N["notification-service (planned)"]
    classDef planned stroke-dasharray: 5 5,color:#777;
    class N planned;
```

- **One Postgres, one database and login role per service.** A service cannot connect to another's database.
- **issuance** is the write side and source of truth; it also runs the outbox relay.
- **verification** reads only its own projection, so it keeps answering when issuance is down.
- **verification-consumer** builds that projection from events, in its own container so it can crash safely.
- **web** serves the UI and proxies `/api/<service>/` on the same origin (no CORS).

```
packages/shared   event schemas, logger, correlation context, auth stub
services/         issuance, verification (API, domain, Drizzle migrations, seed)
apps/web          React UI + nginx config
tests/            Vitest suites run against the Compose stack
```

## 3. Service boundaries and events

**Issuance:** rules, batches, candidates, approvals, audit trail, certificates, outbox.

| Endpoint                                                                    | Who                                |
| --------------------------------------------------------------------------- | ---------------------------------- |
| `GET /courses`, `GET/POST /courses/:id/rules`                               | any user / state officer publishes |
| `POST /batches`, `POST /batches/:id/candidates`, `POST /batches/:id/submit` | centre                             |
| `POST /batches/:id/approve`, `/reject`, `/send-back` (reason required)      | district or state officer          |
| `GET /batches`, `GET /batches/:id`, `GET /batches/:id/history`              | any user, scoped by jurisdiction   |

**Verification:** `GET /verify/:number` (public) → `VALID` / `CANCELLED` / `NOT_FOUND`.

```
DRAFT ─submit─▶ SUBMITTED ─approve─▶ DISTRICT_REVIEW ─2nd officer─▶ STATE_REVIEW ─approve─▶ APPROVED
   ▲─── SENT_BACK ◀── send back (any review step) ── reject ──▶ REJECTED (terminal)
```

**Events.** Every event carries `event_id, type, aggregate_id, aggregate_version, occurred_at,
correlation_id, payload`.

| Event                  | Producer → consumer                                         |
| ---------------------- | ----------------------------------------------------------- |
| `CertificateIssued`    | issuance (final approval) → verification-consumer           |
| `CertificateCancelled` | issuance (planned) → verification-consumer (handler exists) |

Events carry the full certificate snapshot, so consumers apply them as "upsert if newer".

## 4. Key decisions

- **Redis Streams:** Redis is already required, and Streams give consumer groups, acks and redelivery.
  Trade-off: weaker durability than Kafka (up to ~1 s on a crash); the outbox still holds every event.
- **Transactional outbox:** the state change and its event are written in one DB transaction, and a relay
  publishes them. Delivery is at-least-once, so consumers must be idempotent.
- **Idempotent consumer:** `event_id` goes into `processed_events` in the same transaction as the change,
  and `XACK` happens only after commit. Version guards ignore stale or out-of-order events.
- **Optimistic locking:** `UPDATE … WHERE id = $1 AND version = $2`; a lost race returns `409`.
- **Lock order:** every transaction locks the batch row first. A real upload/submit deadlock was reproduced and fixed this way.
- **DB constraints enforce invariants:** unique certificate number, partial unique index (one VALID per
  person per course), unique approval per officer per round, append-only rules (trigger), reasons (`CHECK`).
- **Deterministic certificate numbers** (`SP-ELEC-<hash of batch + candidate>`), so retries can't duplicate.
- **Traceability:** every action records actor, role, time, reason and rule version; correlation IDs flow
  request → outbox → event → consumer logs.

## 5. Setup guide

```bash
git clone <this repo> && cd <repo>
docker compose up -d --build --wait     # migrations + seed run automatically
```

Open **http://localhost:8080** and pick a user in **"Acting as"**:
`centre-admin-1` (Hyderabad centre), `centre-admin-2` (Warangal), `district-officer-1/2/3` (Hyderabad),
`state-officer-1`. The APIs accept the same users via `X-User-Id` / `X-Role` headers.

```bash
npm install && npm test                 # 44 tests against the live stack, incl. failure injection
```

Tests write to the demo database. For clean data afterwards: `docker compose down -v` and start again.

**Watch the system cope with a failure**

```bash
docker compose stop issuance                          # verification keeps answering
docker compose up -d issuance
docker compose kill -s SIGKILL verification-consumer  # restart: no gaps, no duplicates
docker compose up -d verification-consumer
```

CSV upload columns: `candidate_ref,full_name,phone,attendance_pct,marks,practical_passed`

## 6. AI usage

Built feature by feature with an AI coding assistant (Claude Code). How the output was checked:

- No feature was accepted until its tests passed against the real Compose stack (no mocks).
- A claimed-safe locking design was replayed on two DB connections, exposed a deadlock, and was fixed and re-verified.
- Tests with wrong assumptions were corrected (a race loser can get `403`, not only `409`).
- A generated migration that would fail on existing data was hand-edited to backfill.
- Crash recovery was proven with a real SIGKILL; the UI was clicked through in a browser.

## 7. Known limitations and next steps

- **Auth is not implemented** (`X-User-Id` / `X-Role` stand in for JWT/OIDC).
- The event stream is never trimmed (it's the replay log); production would archive it.
- `CertificateIssued` carries name and phone, so Redis holds personal data; verification stores only a masked name.
- Tests share the demo database. The upload-vs-submit HTTP race test is a smoke check; the SQL replay is the proof.
- No rate limit on public verify yet; no pagination on `GET /batches` (capped at 200).

**Next:** partner bulk verify with a Redis token-bucket rate limit → cancellation → read-model rebuild from the
stream → WhatsApp/SMS delivery with fallback. Later: PDF/QR certificates, correction requests, officer hand-over
and SLA escalation, signed partner webhooks, real auth, OpenAPI spec.
