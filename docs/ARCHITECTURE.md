# VivaAI — System Architecture

**Version:** 2.0 (Competition Edition)  
**Stack:** Next.js 16 (App Router), React 19, TypeScript, MediaPipe FaceMesh (WASM), Node.js `node:sqlite` (WAL Mode)

---

## 1. High-Level Architectural Diagram

```
+-----------------------------------------------------------------------------------+
|                                CLIENT BROWSER (EDGE)                              |
|                                                                                   |
|  +------------------------+   +------------------------+   +-------------------+  |
|  |   Webcam Video Stream  |   |   Microphone Stream    |   |   Exam Control    |  |
|  |  +------------------+  |   |  +------------------+  |   |   Countdown HUD   |  |
|  |  | MediaPipe Face   |  |   |  | Web Speech API   |  |   |  Phase Controller |  |
|  |  | Mesh (WASM edge) |  |   |  | (Browser ASR)    |  |   |  Recovery Timer   |  |
|  |  +------------------+  |   |  +------------------+  |   +-------------------+  |
|  |  | Scale-Aware NMS  |  |   |  | Audio Activity   |  |                          |
|  |  | Anti-Jitter FSM  |  |   |  | Detection (VAD)  |  |                          |
|  |  +------------------+  |   |  +------------------+  |                          |
|  +------------------------+   +------------------------+                          |
|              |                             |                                      |
+--------------|-----------------------------|--------------------------------------+
               | Local Events (JSON)         | Transcripts (Text)
               v                             v
+-----------------------------------------------------------------------------------+
|                           VIVAAI APPLICATION SERVER                               |
|                                                                                   |
|  +------------------------+   +------------------------+   +-------------------+  |
|  | Interviewer Engine     |   | Scoring Service        |   | Integrity Policy  |  |
|  | - Question Bank        |   | - 5-Dimension Rubric   |   | - 20s Recovery    |  |
|  | - Depth Adaptivity     |   | - Weight Calculation   |   | - Violation Log   |  |
|  | - Hinglish Normalizer  |   | - Audit Notes          |   | - Mandatory Review|  |
|  +------------------------+   +------------------------+   +-------------------+  |
|                                            |                                      |
|                                            v                                      |
|  +-----------------------------------------------------------------------------+  |
|  |                      PERSISTENCE LAYER (node:sqlite)                        |  |
|  | - PRAGMA journal_mode = WAL;                                                |  |
|  | - PRAGMA synchronous = NORMAL;                                              |  |
|  | - Tables: sessions, turns, transcripts, integrity_events, device_events     |  |
|  +-----------------------------------------------------------------------------+  |
+-----------------------------------------------------------------------------------+
                                             |
                                             v
+-----------------------------------------------------------------------------------+
|                              FACULTY AUDIT PORTAL                                 |
| - Filter by Mandatory Review / Normal Sessions                                    |
| - Inspect Phase Progression Timestamps & Turn Diffs                               |
| - Overwrite / Confirm Provisional AI Scores with Permanent Audit Records         |
+-----------------------------------------------------------------------------------+
```

---

## 2. Core Architectural Pillars

### 2.1 Edge-Computed Video & Integrity Pipeline
To guarantee complete user privacy and eliminate expensive cloud video streaming costs, computer vision executes entirely in the user's browser using `@mediapipe/face_detection` compiled to WebAssembly (WASM):
- **Distant Background Face Detection:** Configured with `minDetectionConfidence: 0.40` and minimum bounding box dimensions down to `14px` (or `150px²` frame area). This ensures individuals entering the background 6–10 feet away are detected.
- **Scale-Aware Non-Maximum Suppression (NMS):** Background faces with an area ratio $> 2.5\times$ smaller than the foreground student are preserved as distinct faces rather than being suppressed.
- **2,000 ms Anti-Jitter Smoothing:** Single-frame blips or lighting glitches are smoothed over a 2-second rolling window to prevent spurious warning increments.
- **Zero Raw Video Storage:** Frame buffers are processed in memory and released immediately. Only when a confirmed incident occurs is a single downscaled snapshot encoded for faculty auditing.

### 2.2 15-Minute Autonomous Phase Engine
The viva schedule is strictly divided into 5 phases with microsecond boundary enforcement:
- **00:00–01:00 — Warmup:** Non-assessed project introduction and comfort building.
- **01:00–05:00 — Fundamentals:** 2–3 core questions from Operating Systems, Computer Networks, DBMS, and OOP with follow-ups.
- **05:00–10:00 — Depth:** Adaptive selection of candidate's strongest demonstrated topic with architectural "why", trade-off, and edge-case questions.
- **10:00–14:00 — Applied Problem:** Multi-dimensional engineering scenario (e.g., high-throughput thread pool starvation or database lock contention).
- **14:00–15:00 — Wrapup:** Reflective closing remarks (non-assessed).

### 2.3 Deterministic Natural Language Evaluator
Instead of relying on non-deterministic external LLM APIs (which introduce latency spikes, network failures, prompt injection vulnerabilities, and recurring token costs), VivaAI uses a deterministic evaluation engine:
- **Lexical & Phonetic Normalizer:** Handles common Indian-accent phoneme variations ("hold and weight", "pacet", "link list") and Hinglish contractions.
- **Stemming & Synonym Graphs:** Expands technical terminology with hierarchical domain aliases.
- **Strict Scoring Bounds:** Mathematically deterministic with standard deviation $\sigma = 0.00$.

### 2.4 Persistence & Concurrency
- Implemented with Node.js 22 native `node:sqlite` (`DatabaseSync`).
- Configured with `PRAGMA journal_mode = WAL;` (Write-Ahead Logging) and `PRAGMA synchronous = NORMAL;`.
- Readers do not block writers, and writers do not block readers.
- In-flight session updates are isolated; each candidate session operates within isolated row partitions.
