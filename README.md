# SkillPass

Certificate issuance and verification for a (fictional) state skills programme. Training centres
upload batches of candidates, officers approve them, certificates are issued to every qualified
candidate, and anyone can verify a certificate, even while issuance is down.

## 1. Requirements and assumptions

**Assumptions where the brief was unclear**

- District check = **2 distinct officers**, counted per _review round_ (a resubmitted batch starts fresh).
  So approvals are unique on `(batch_id, review_round, officer_id)`, a deliberate change from `(batch_id, officer_id)`.
- District officers act only on batches from their own district.
- A batch locks to the rule in force at its **first** submission; a sent-back batch keeps it.
- Re-uploading **replaces** the candidate list, so retries are harmless. Max 5,000 rows per upload.
- One **VALID** certificate per person per course. Already-certified candidates are skipped with a note.
- Public verification shows only number, status, course, issue date and a masked name (`A*** K***`).
- Reject is terminal; send back is not. Both require a reason. Meeting a threshold exactly is a pass.

## 2. Architecture

- **One Postgres, one database and login role per service.** A service cannot connect to another's database.
- **issuance** is the write side and source of truth; it also runs the outbox relay.
- **verification** reads only its own projection, so it keeps answering when issuance is down.
- **verification-consumer** builds that projection from events, in its own container so it can crash safely.
- **web** serves the UI and proxies `/api/<service>/` on the same origin (no CORS).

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

## 6. AI usage

Built feature by feature with an AI coding assistant (Claude Code). How the output was checked:

- No feature was accepted until its tests passed against the real Compose stack (no mocks).
- A claimed-safe locking design was replayed on two DB connections, exposed a deadlock, and was fixed and re-verified.
- Tests with wrong assumptions were corrected (a race loser can get `403`, not only `409`).

## 7. Known limitations 

- Auth is not implemented 
- The event stream is never trimmed (it's the replay log); production would archive it.
- `CertificateIssued` carries name and phone, so Redis holds personal data; verification stores only a masked name.
- No rate limit on public verify yet; no pagination on `GET /batches` (capped at 200).
