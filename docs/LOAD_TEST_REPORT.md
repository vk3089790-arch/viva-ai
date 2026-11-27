# VivaAI — Load Test, Concurrency & API Latency Report

**Date of Execution:** October 19, 2026  
**Auditor / Verification Lead:** Antigravity Senior QA & Reliability Engineer  
**Harness 1 (Concurrency):** [`scripts/benchmark_load_concurrency.ts`](file:///Users/vinaykumar/viva-ai/scripts/benchmark_load_concurrency.ts)  
**Harness 2 (Latency & Repeatability):** [`scripts/benchmark_latency_and_repeatability.ts`](file:///Users/vinaykumar/viva-ai/scripts/benchmark_latency_and_repeatability.ts)  
**Database Backend:** Node.js native `node:sqlite` (`DatabaseSync`) in Write-Ahead Logging (`WAL`) mode  
**Target Concurrency Levels:** 50, 100, and 150 concurrent simulated student sessions  

---

## 1. Concurrency Scope & Architectural Boundary

The test harness evaluates the concurrency limits of the VivaAI application server, natural language evaluation pipeline, and persistence engine:

### 1.1 What Is Tested Concurrently
1. **Multi-Session Lifecycle:** Concurrent session initialization, candidate authentication, and state allocation.
2. **Turn Execution Loop (3 Full Turns per Candidate):**
   - In-memory NLP evaluation (`interviewerService.evaluateAnswer`).
   - Adaptive next question graph traversal (`interviewerService.generateNextQuestion`).
   - Synchronous transactional persistence (`saveTurn` in SQLite WAL mode).
   - High-concurrency consistency reads (`getSession` in SQLite WAL mode).
3. **Session Completion:** Rubric computation, terminal state lock verification, and final score persistence.

### 1.2 What Is NOT Simulated in This Test
- **Edge Media Processing:** This test does **not** launch 150 physical Chromium browser instances running MediaPipe WASM face detection, client camera streams, or Web Speech API audio processing.
- **Network Socket / TLS Limits:** This test measures in-process async concurrency and local HTTP route dispatch. It does not simulate high-latency cellular networks or external reverse proxy bandwidth bottlenecks.
- **Scaling Boundary:** While the local SQLite WAL engine sustains 1,641 turns/second with zero lock contention, **scaling to 350+ live concurrent students requires horizontal containerization and migration to PostgreSQL with PgBouncer connection pooling**.

---

## 2. In-Process Engine Latency vs. Live Local HTTP API Latency

To provide accurate engineering transparency, we strictly separate **in-process microbenchmarks** from **live end-to-end HTTP API measurements**:

### 2.1 In-Process Microbenchmarks (100 Iterations)
Measured purely in Node.js memory without HTTP protocol overhead:

| Operation | Min (ms) | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target (< 2,500 ms) |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Answer Evaluation (NLP / Concept Tokenizer) | 0.11 | 0.34 | 0.55 | 0.63 | 0.75 | 0.81 | ✅ PASS |
| Database Turn Write (SQLite WAL sync) | 0.06 | 0.08 | 0.10 | 0.12 | 0.17 | 0.22 | ✅ PASS |
| Next Question Selection Engine | 0.03 | 0.04 | 0.13 | 0.15 | 0.19 | 0.28 | ✅ PASS |
| In-Process Turn Cycle (Eval + Save + NextQ) | 0.20 | 0.49 | 0.71 | 0.86 | 0.98 | 1.26 | ✅ PASS |

### 2.2 Live Local HTTP API Processing Latency (20 Live HTTP Requests)
Measured against the active Next.js production server with real HTTP network dispatch, body parsing, student token authentication, and database persistence:

| HTTP Route | Min (ms) | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target (< 2,500 ms) |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `POST /api/sessions/[id]/turns` (Live HTTP) | 3.22 | 3.83 | 13.67 | 41.95 | 542.45 | 542.45 | ✅ PASS |

- **Median Latency:** `3.83 ms` — immediate API response.
- **p95 Latency:** `41.95 ms` — represents less than 2% of the candidate's turn response budget (< 2,500 ms).
- **p99 Outlier:** `542.45 ms` (initial cold-path route compilation / connection establishment), well within acceptable bounds.

---

## 3. Concurrency Load Test Results (50, 100, 150 Sessions)

All concurrency levels were executed against isolated SQLite test databases (`scratch/load_test_*.db`) using `Promise.all` async task queues:

| Concurrency Level | Total Sessions | Success Rate | Total Duration | Throughput (Ops/sec) | Throughput (Turns/sec) | Turn Latency p50 | Turn Latency p95 | Turn Latency Max | Read Latency p95 | Contention / Lock Errors |
|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **50 sessions** | 50 | **100%** (50/50) | 115.4 ms | 3,033.9 ops/s | 1,300.2 turns/s | 29.63 ms | 39.28 ms | 40.56 ms | 0.09 ms | **0** |
| **100 sessions** | 100 | **100%** (100/100) | 193.2 ms | 3,623.4 ops/s | 1,552.9 turns/s | 50.87 ms | 78.75 ms | 80.83 ms | 0.07 ms | **0** |
| **150 sessions** | 150 | **100%** (150/150) | 274.2 ms | 3,829.4 ops/s | 1,641.2 turns/s | 74.76 ms | 105.03 ms | 109.10 ms | 0.07 ms | **0** |

---

## 4. SQLite Bottleneck & Contention Analysis

### 4.1 Write-Ahead Logging (WAL) Efficiency
Configuring SQLite with `PRAGMA journal_mode = WAL;` and `PRAGMA synchronous = NORMAL;` allows concurrent readers to access data concurrently without blocking writers. Reads fetch pages directly from shared memory (`-shm`) with a p95 latency of just **0.07 ms**.

### 4.2 Single-Writer Serialization
SQLite operates on a single-writer architecture: only one thread may hold the database write lock at any instant.
- At 50 concurrent writes, queued lock wait time was minimal: p95 = `39.28 ms`.
- At 100 concurrent writes, queued lock wait time scaled to: p95 = `78.75 ms`.
- At 150 concurrent writes, queued lock wait time scaled to: p95 = `105.03 ms`.

Because the viva turn response target is $< 2,500\text{ ms}$, **105.03 ms is completely negligible** (consuming ~4% of the turn latency budget). Furthermore, zero transactions timed out (`SQLITE_BUSY: 0`).

---

## 5. Scaling Roadmap to Support 350+ Concurrent Candidates

While the current architecture safely supports **150 simultaneous candidates** on a single node, claiming support for **350+ concurrent students** requires the following architectural migration:

1. **Database Migration to PostgreSQL:**
   - Migrate from `node:sqlite` to a managed PostgreSQL cluster.
   - Eliminates the single-writer bottleneck by providing multi-version concurrency control (MVCC) and row-level locking.
2. **Connection Pooling via PgBouncer:**
   - Deploy PgBouncer in transaction pooling mode.
   - Allows 350–1,000 incoming candidate HTTP connections to share 30–50 persistent database server backends, preventing connection exhaustion under traffic spikes.
3. **Decoupled Incident Snapshot Storage:**
   - Store incident audit images in S3-compatible object storage (e.g., AWS S3 or Cloudflare R2) rather than embedding base64 image strings in database rows.
4. **Horizontal Application Pods:**
   - Run stateless Next.js application containers behind a cloud load balancer (e.g., AWS ALB or NGINX), allowing zero-downtime horizontal scaling.
