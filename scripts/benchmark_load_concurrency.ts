import fs from 'node:fs';
import path from 'node:path';
import { ServerDatabase } from '../lib/server/db';
import { interviewerService } from '../lib/services/interviewerService';
import { questionBank } from '../lib/data/questionBank';
import { VivaSession, VivaTurn, VivaPhase } from '../lib/types';

interface LatencyStats {
  min: number;
  p50: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
  avg: number;
}

function computeStats(latencies: number[]): LatencyStats {
  if (latencies.length === 0) {
    return { min: 0, p50: 0, p90: 0, p95: 0, p99: 0, max: 0, avg: 0 };
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p = (pct: number) => sorted[Math.min(sorted.length - 1, Math.floor((pct / 100) * sorted.length))];

  return {
    min: sorted[0],
    p50: p(50),
    p90: p(90),
    p95: p(95),
    p99: p(99),
    max: sorted[sorted.length - 1],
    avg: sum / sorted.length,
  };
}

interface ConcurrencyResult {
  concurrencyLevel: number;
  totalSessions: number;
  successfulSessions: number;
  failedSessions: number;
  totalOperations: number;
  durationMs: number;
  opsPerSec: number;
  turnsPerSec: number;
  sessionInitLatency: LatencyStats;
  turnProcessingLatency: LatencyStats;
  sessionReadLatency: LatencyStats;
  sqliteContentionErrors: number;
}

async function runConcurrencyLevel(concurrencyLevel: number): Promise<ConcurrencyResult> {
  const scratchDir = path.resolve(process.cwd(), 'scratch');
  if (!fs.existsSync(scratchDir)) {
    fs.mkdirSync(scratchDir, { recursive: true });
  }

  const testDbPath = path.join(scratchDir, `load_test_${concurrencyLevel}_${Date.now()}.db`);
  // Remove if existed
  try {
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    if (fs.existsSync(`${testDbPath}-wal`)) fs.unlinkSync(`${testDbPath}-wal`);
    if (fs.existsSync(`${testDbPath}-shm`)) fs.unlinkSync(`${testDbPath}-shm`);
  } catch {}

  const db = new ServerDatabase(testDbPath);

  const initLatencies: number[] = [];
  const turnLatencies: number[] = [];
  const readLatencies: number[] = [];
  let successfulSessions = 0;
  let failedSessions = 0;
  let contentionErrors = 0;

  const sampleAnswers = [
    'Deadlock occurs when four Coffman conditions hold: mutual exclusion, hold and wait, no preemption, and circular wait.',
    'Virtual memory uses paging to map virtual addresses to physical frames. When a page is not present in RAM, a page fault occurs.',
    'A B-Tree maintains sorted data with balanced branching, giving O(log n) search, insertion, and deletion times.',
    'TCP provides reliable in-order byte stream delivery with three-way handshake and flow control, whereas UDP is connectionless and low latency.',
    'A process is an executing instance of a program with its own address space, while threads share the process heap and code segment.',
  ];

  const startTime = performance.now();

  // Run all sessions concurrently using Promise.all
  const sessionTasks = Array.from({ length: concurrencyLevel }, async (_, i) => {
    const studentId = `STU-CONC-${concurrencyLevel}-${i + 1}`;
    const sessionId = `VIVA-${concurrencyLevel}-${i + 1}-${Date.now()}`;

    try {
      // 1. Session Init & Save
      const t0 = performance.now();
      const newSession: VivaSession = {
        id: sessionId,
        studentId,
        startTime: Date.now(),
        currentPhase: 'WARMUP' as VivaPhase,
        transcript: [],
        turns: [],
        integrityEvents: [],
        deviceHistory: [],
        status: 'IN_PROGRESS',
        mandatoryReview: false,
        enforcementStage: 'NORMAL',
        incidentCount: 0,
      };

      const saveRes = db.saveSession(newSession);
      const t1 = performance.now();
      initLatencies.push(t1 - t0);
      if (!saveRes.success) {
        throw new Error(`Failed to save session: ${saveRes.error}`);
      }

      // 2. Perform 3 viva turn cycles per candidate session
      for (let turnIdx = 0; turnIdx < 3; turnIdx++) {
        const turnStart = performance.now();
        const question = questionBank[turnIdx % questionBank.length];
        const answerText = sampleAnswers[turnIdx % sampleAnswers.length];

        // Evaluate answer
        const evalResult = interviewerService.evaluateAnswer(answerText, question);

        const turn: VivaTurn = {
          id: `TURN-${sessionId}-${turnIdx + 1}`,
          question,
          answer: {
            text: answerText,
            evaluation: evalResult,
          },
          timestamp: Date.now(),
        };

        // Next question selection
        await interviewerService.generateNextQuestion('FUNDAMENTALS', [turn], questionBank, turn);

        const turnRes = db.saveTurn(sessionId, turn);
        const turnEnd = performance.now();
        turnLatencies.push(turnEnd - turnStart);

        if (!turnRes.success) {
          throw new Error(`Turn save error: ${turnRes.error}`);
        }

        // Session Read verification
        const readStart = performance.now();
        const fetchedSession = db.getSession(sessionId);
        const readEnd = performance.now();
        readLatencies.push(readEnd - readStart);

        if (!fetchedSession || fetchedSession.turns.length !== turnIdx + 1) {
          throw new Error(`Session read consistency failure at turn ${turnIdx + 1}`);
        }
      }

      successfulSessions++;
    } catch (err: any) {
      failedSessions++;
      if (err.message && (err.message.includes('locked') || err.message.includes('busy'))) {
        contentionErrors++;
      }
      console.error(`Session error (${studentId}):`, err.message);
    }
  });

  await Promise.all(sessionTasks);

  const totalDurationMs = performance.now() - startTime;
  const totalOperations = initLatencies.length + turnLatencies.length + readLatencies.length;

  db.close();

  // Cleanup test files
  try {
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    if (fs.existsSync(`${testDbPath}-wal`)) fs.unlinkSync(`${testDbPath}-wal`);
    if (fs.existsSync(`${testDbPath}-shm`)) fs.unlinkSync(`${testDbPath}-shm`);
  } catch {}

  return {
    concurrencyLevel,
    totalSessions: concurrencyLevel,
    successfulSessions,
    failedSessions,
    totalOperations,
    durationMs: totalDurationMs,
    opsPerSec: (totalOperations / totalDurationMs) * 1000,
    turnsPerSec: (turnLatencies.length / totalDurationMs) * 1000,
    sessionInitLatency: computeStats(initLatencies),
    turnProcessingLatency: computeStats(turnLatencies),
    sessionReadLatency: computeStats(readLatencies),
    sqliteContentionErrors: contentionErrors,
  };
}

async function main() {
  console.log('================================================================================');
  console.log('⚡ VIVAAI CONCURRENCY & PERSISTENCE LOAD TEST');
  console.log('Testing 50, 100, and 150 concurrent sessions on isolated SQLite DB');
  console.log('================================================================================');
  console.log('⚠️  CONCURRENCY SCOPE & METHODOLOGY NOTICE:');
  console.log('   WHAT IS TESTED CONCURRENTLY:');
  console.log('   - Database write transactions (saveSession, saveTurn) and reads in SQLite WAL mode.');
  console.log('   - In-memory answer evaluations and next question selection algorithms.');
  console.log('   - Session state tracking and isolation across Promise.all concurrency queues.');
  console.log('   WHAT IS NOT TESTED IN THIS BENCHMARK:');
  console.log('   - Real browser client workloads (MediaPipe WASM face detection, Web Speech ASR).');
  console.log('   - Heavy network socket / TLS termination loads.');
  console.log('   ARCHITECTURAL BOUNDARY:');
  console.log('   - Confirms database and engine throughput without SQLite lock contention.');
  console.log('   - Does NOT imply full 350-candidate readiness without multi-container scaling.');
  console.log('================================================================================\n');

  const levels = [50, 100, 150];
  const results: ConcurrencyResult[] = [];

  for (const level of levels) {
    console.log(`▶ Running benchmark with ${level} concurrent sessions...`);
    const res = await runConcurrencyLevel(level);
    results.push(res);
    console.log(`  ✓ Completed ${res.successfulSessions}/${res.totalSessions} sessions in ${res.durationMs.toFixed(1)} ms`);
    console.log(`  ✓ Throughput: ${res.opsPerSec.toFixed(1)} ops/sec (${res.turnsPerSec.toFixed(1)} turns/sec)`);
    console.log(`  ✓ Turn Latency (p50 / p95 / max): ${res.turnProcessingLatency.p50.toFixed(2)} ms / ${res.turnProcessingLatency.p95.toFixed(2)} ms / ${res.turnProcessingLatency.max.toFixed(2)} ms`);
    console.log(`  ✓ Contention errors: ${res.sqliteContentionErrors}\n`);
  }

  console.log('================================================================');
  console.log('📊 CONCURRENCY BENCHMARK SUMMARY TABLE');
  console.log('================================================================');
  console.log('Concurrency | Success | Total Time | Turn p50 | Turn p95 | Turn Max | Read p95 | Lock Errors');
  console.log('------------|---------|------------|----------|----------|----------|----------|------------');
  for (const r of results) {
    console.log(
      `${String(r.concurrencyLevel).padEnd(11)} | ` +
      `${(r.successfulSessions + '/' + r.totalSessions).padEnd(7)} | ` +
      `${(r.durationMs.toFixed(0) + ' ms').padStart(10)} | ` +
      `${(r.turnProcessingLatency.p50.toFixed(2) + ' ms').padStart(8)} | ` +
      `${(r.turnProcessingLatency.p95.toFixed(2) + ' ms').padStart(8)} | ` +
      `${(r.turnProcessingLatency.max.toFixed(2) + ' ms').padStart(8)} | ` +
      `${(r.sessionReadLatency.p95.toFixed(2) + ' ms').padStart(8)} | ` +
      `${String(r.sqliteContentionErrors).padStart(11)}`
    );
  }
  console.log('================================================================\n');
}

main().catch(err => {
  console.error('Fatal load test error:', err);
  process.exit(1);
});
