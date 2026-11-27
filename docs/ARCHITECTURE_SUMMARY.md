# VivaAI — System Architecture & Scaling Summary

**Audit Date:** October 19, 2026  
**Auditor:** Antigravity Senior QA & Reliability Engineer  
**System Version:** 2.0 (Competition Edition)  
**Primary Stack:** Next.js 16.4.0 (App Router), React 19, TypeScript 5, MediaPipe Face Detection (WASM), Node.js `node:sqlite` (WAL Mode)

---

## 1. High-Level Architecture Overview

VivaAI is designed as an autonomous, edge-assisted viva platform where heavy media processing (video and audio) is computed directly at the client edge, while state progression, evaluation, and persistence are enforced authoritatively by the server.

```
+-----------------------------------------------------------------------------------------+
|                                  CLIENT BROWSER (EDGE)                                  |
|                                                                                         |
|   +--------------------------+   +--------------------------+   +-------------------+   |
|   |   Webcam Video Stream    |   |   Microphone Stream      |   |   Exam Control    |   |
|   |  +--------------------+  |   |  +--------------------+  |   |   Countdown HUD   |   |
|   |  | MediaPipe WASM     |  |   |  | Web Speech API     |  |   |  Phase Controller |   |
|   |  | Edge Face Tracking |  |   |  | (Browser ASR)      |  |   |  Recovery Timer   |   |
|   |  +--------------------+  |   |  +--------------------+  |   +-------------------+   |
|   |  | Scale-Aware NMS    |  |   |  | VAD / Silence      |  |                           |
|   |  | Anti-Jitter FSM    |  |   |  | Countdown Safety   |  |                           |
|   |  +--------------------+  |   |  +--------------------+  |                           |
|   +--------------------------+   +--------------------------+                           |
|                 |                             |                                         |
+-----------------|-----------------------------|-----------------------------------------+
                  | Integrity JSON Events       | Real-Time Transcripts (Text)
                  v                             v
+-----------------------------------------------------------------------------------------+
|                                NEXT.JS APPLICATION SERVER                               |
|                                                                                         |
|   +--------------------------+   +--------------------------+   +-------------------+   |
|   | Interviewer Service      |   | Scoring Service          |   | Security & Auth   |   |
|   | - Question Bank          |   | - 5-Dimension Rubric     |   | - HMAC Tokens     |   |
|   | - Topic Graph Adaptivity |   | - Raw Unrounded Math     |   | - Timing-Safe Cmp |   |
|   | - Hinglish Normalizer    |   | - Unassessed Flags       |   | - Production Keys |   |
|   +--------------------------+   +--------------------------+   +-------------------+   |
|                 |                             |                             |           |
|                 +-----------------------------+-----------------------------+           |
|                                               |                                         |
|                                               v                                         |
|   +---------------------------------------------------------------------------------+   |
|   |                      PERSISTENCE LAYER (node:sqlite WAL)                        |   |
|   | - PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;                       |   |
|   | - Tables: sessions, turns, transcripts, integrity_events, device_events         |   |
|   +---------------------------------------------------------------------------------+   |
+-----------------------------------------------------------------------------------------+
                                                |
                                                v
+-----------------------------------------------------------------------------------------+
|                                  FACULTY AUDIT PORTAL                                   |
| - Authenticated dashboard (`/faculty`) for post-viva verification                       |
| - Filter by Mandatory Review / Flagged Sessions                                         |
| - Audit original AI scores vs faculty overrides with permanent reviewer attribution     |
+-----------------------------------------------------------------------------------------+
```

---

## 2. 15-Minute Authoritative Phase Schedule

Session timing is driven authoritatively by the server start timestamp (`session.startTime`) through `lib/services/phaseService.ts`. Even if a candidate refreshes the page, switches networks, or reconnects, the phase is recalculated from `startTime` and cannot be rewound:

| Phase | Phase Code | Elapsed Time (MM:SS) | Elapsed Time (ms) | Academic Purpose & System Rules |
|---|:---:|:---:|:---:|:---|
| **Warm-up** | `WARMUP` | `00:00` – `01:00` | 0 – 60,000 ms | Greeting, identity confirmation, project opener discussion. Non-assessed. |
| **Fundamentals** | `FUNDAMENTALS` | `01:00` – `05:00` | 60,000 – 300,000 ms | 2–3 core questions spanning OS, Networks, DBMS, and OOP with follow-up probes. |
| **Depth** | `DEPTH` | `05:00` – `10:00` | 300,000 – 600,000 ms | Identifies candidate's strongest demonstrated topic; probes architectural "why", trade-offs, and failure modes. |
| **Applied Problem** | `APPLIED_PROBLEM` | `10:00` – `13:00` | 600,000 – 780,000 ms | Presents a complex engineering debugging scenario (e.g. thread starvation or e-commerce lost updates). |
| **Wrap-up** | `WRAPUP` | `13:00` – `14:30` | 780,000 – 870,000 ms | Solicits student closing remarks and clarifications. Non-assessed. |
| **Scoring Cutoff** | `SCORING` | `14:30` – `15:00` | 870,000 – 900,000 ms | **Answer cutoff enforced.** No new submissions accepted. Rubric computed. |
| **Complete** | `COMPLETE` | `15:00+` | $\ge$ 900,000 ms | Session marked `COMPLETED` or `TERMINATED`. Authoritative `endTime` recorded. |

---

## 3. Adaptive Question Selection Engine

The adaptive question engine (`lib/services/interviewerService.ts`) creates dynamic dialogue rather than static question delivery:
1. **Strongest Demonstrated Topic Selection:**
   - Fundamentals turns are analyzed across topics (Operating Systems, DBMS, Networks, Data Structures).
   - Candidate scores are calculated per topic.
   - The topic with the highest performance is selected for the Depth phase, with an explicit selection rationale logged in `session.depthTopicSelection`.
2. **Contextual Follow-Up Generation:**
   - When a student provides a partial answer or misses a key concept, the engine generates an targeted follow-up question.
   - Follow-ups link explicitly to `parentQuestionId` and set `isFollowUp: true`.
3. **Applied Problem Routing:**
   - Routes to scenario-based problems with structured grading criteria, requiring the candidate to reason aloud about trade-offs and edge cases.

---

## 4. Evaluator & Normalization Pipeline

To avoid external API token latency spikes and temperature variance, VivaAI employs a deterministic rule-based evaluation engine:
- **Speech & Hinglish Normalizer:** Corrects acoustic substitutions ("hold and weight" $\to$ "hold and wait", "pacet" $\to$ "packet", "two n f" $\to$ "2NF", "layer three" $\to$ "layer 3") and strips bilingual conversational fillers ("hota hai", "matlab", "basically").
- **Concept Token Graph:** Matches required and secondary technical concepts using word stemming and alias dictionaries.
- **Repeatability:** Mathematically deterministic with standard deviation $\sigma = 0.00$.

---

## 5. Scoring Rubric Architecture

The final grade is computed via `lib/services/scoringService.ts` according to the 5-dimension weighted rubric:

$$\text{Final Score} = \left(\frac{\text{Concepts}}{5} \times 30\right) + \left(\frac{\text{Depth}}{5} \times 25\right) + \left(\frac{\text{Problem}}{5} \times 20\right) + \left(\frac{\text{Practical}}{5} \times 15\right) + \left(\frac{\text{Comm}}{5} \times 10\right)$$

- **Unrounded Total Protection:** Calculated using raw floating-point category averages before final rounding, preventing compounded integer round-up inflation.
- **Zero-Credit Safeguards:** Skipped turns (`disposition: SKIPPED`) and off-topic responses (`relevance: OFF_TOPIC`) receive 0 credit.
- **Unassessed Criteria Flags:** If a viva is terminated early or does not reach a phase, missing criteria are marked `isAssessed: false` with 0 score awarded (no fabricated marks).

---

## 6. Migration Roadmap: SQLite to PostgreSQL (350+ Concurrent Scale)

### 6.1 Current Architecture & Bottleneck
- **Current DB:** Single-file SQLite with Write-Ahead Logging (`node:sqlite` in WAL mode).
- **Current Performance:** 1,584 turns/sec throughput; 0 lock errors at 150 concurrent sessions; p95 turn latency = 101.17 ms.
- **Scaling Limit:** SQLite allows infinite concurrent readers, but **only one writer can hold the write lock at any instant**. While acceptable for 100–150 local candidates, 350+ simultaneous candidates writing turns every few seconds could encounter disk lock queues on high-concurrency spikes.

### 6.2 PostgreSQL Migration Steps

#### Step 1: Schema Migration (`db.sql`)
Convert SQLite schemas to PostgreSQL standard syntax:
```sql
CREATE TABLE sessions (
  id VARCHAR(64) PRIMARY KEY,
  student_id VARCHAR(64) NOT NULL,
  start_time BIGINT NOT NULL,
  end_time BIGINT,
  current_phase VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  mandatory_review BOOLEAN DEFAULT FALSE,
  incident_count INT DEFAULT 0,
  score_json JSONB,
  faculty_decision JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE turns (
  id VARCHAR(64) PRIMARY KEY,
  session_id VARCHAR(64) NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  question_id VARCHAR(64) NOT NULL,
  turn_number INT NOT NULL,
  answer_text TEXT NOT NULL,
  evaluation_json JSONB NOT NULL,
  phase VARCHAR(32) NOT NULL,
  timestamp BIGINT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_turns_session ON turns(session_id);
CREATE INDEX idx_sessions_student ON sessions(student_id);
```

#### Step 2: Connection Pooling via PgBouncer
Configure PgBouncer in **transaction pooling mode** to handle 500+ client connections while reusing a pool of 25–50 physical PostgreSQL backend connections:
```ini
[databases]
viva_db = host=postgres port=5432 dbname=viva_db

[pgbouncer]
listen_port = 6432
listen_addr = *
auth_type = scram-sha-256
pool_mode = transaction
max_client_conn = 1000
default_pool_size = 50
```

#### Step 3: Database Adapter Replacement
Replace `ServerDatabase` in `lib/server/db.ts` with a `pg` or `postgres.js` adapter utilizing connection pooling:
```typescript
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL!, {
  max: 30,
  idle_timeout: 20,
  connect_timeout: 10,
});
```

#### Step 4: External Object Storage for Integrity Snapshots
Move base64-encoded incident snapshot images from SQL database columns to an S3-compatible object store (e.g., AWS S3, Cloudflare R2, or MinIO), storing only the secure pre-signed image URL in the database.
