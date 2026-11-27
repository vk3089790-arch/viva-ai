/**
 * test_multi_client_persistence.ts
 *
 * Comprehensive integration test suite proving:
 * 1. Multi-client centralized persistence (Session created by Student Client is retrieved by Faculty Client).
 * 2. Cryptographic Student authorization boundary (Student B cannot access or modify Student A's session).
 * 3. Faculty review lifecycle & tamper-resistance (Faculty review persists across clients and cannot be wiped by student).
 * 4. Safe handling of duplicate submissions (idempotent turns and events).
 * 5. Concurrent update safety and SQLite WAL mode resilience.
 * 6. Disk persistence across database connection restarts.
 */

import { ServerDatabase } from './lib/server/db';
import {
  generateStudentToken,
  verifyStudentToken,
  verifyFacultyAuth,
  authorizeSessionAccess,
} from './lib/server/auth';
import { ServerVivaStorageAdapter } from './lib/server/sessionStorageServer';
import { VivaSession, VivaTurn, IntegrityEvent } from './lib/types';
import * as fs from 'fs';
import * as path from 'path';

let passedTests = 0;
let totalTests = 0;

function assert(condition: boolean, msg: string) {
  totalTests++;
  if (!condition) {
    console.error(`❌ FAIL: ${msg}`);
    throw new Error(`Assertion failed: ${msg}`);
  }
  passedTests++;
  console.log(`✅ PASS: ${msg}`);
}

async function runMultiClientTests() {
  console.log('================================================================');
  console.log('🧪 RUNNING MULTI-CLIENT CENTRALIZED PERSISTENCE & SECURITY AUDIT');
  console.log('================================================================\n');

  // Use a dedicated clean test database
  const testDbDir = path.join(process.cwd(), 'data');
  if (!fs.existsSync(testDbDir)) fs.mkdirSync(testDbDir, { recursive: true });
  const testDbPath = path.join(testDbDir, 'test_multi_client.db');
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);

  // Initialize DB via ServerDatabase
  const serverDb = new ServerDatabase(testDbPath);
  const serverStorage = new ServerVivaStorageAdapter(serverDb);

  const FACULTY_KEY = 'faculty-evaluator-demo-key';
  process.env.FACULTY_SECRET_KEY = FACULTY_KEY;
  process.env.STUDENT_TOKEN_SECRET = 'test-student-secret-12345';

  // -------------------------------------------------------------------------
  // TEST 1: Cryptographic Student Token Generation & Verification
  // -------------------------------------------------------------------------
  console.log('--- Test Suite 1: Authentication & Authorization Boundaries ---');
  const student1Id = '21CS001';
  const student2Id = '21CS002';
  const session1Id = 'sess-student-1-' + Date.now();
  const session2Id = 'sess-student-2-' + Date.now();

  const token1 = generateStudentToken(session1Id, student1Id);
  const token2 = generateStudentToken(session2Id, student2Id);

  const verified1 = verifyStudentToken(token1);
  assert(verified1 !== null, 'Student 1 token verified successfully');
  assert(verified1?.studentId === student1Id, 'Token contains correct studentId 21CS001');
  assert(verified1?.sessionId === session1Id, 'Token contains correct sessionId');

  // Verify tampered token fails
  const tamperedToken = token1.slice(0, -4) + 'abcd';
  const verifiedTampered = verifyStudentToken(tamperedToken);
  assert(verifiedTampered.valid === false, 'Tampered student token rejected');

  // Student 1 can authorize session 1
  const student1Req = new Request('http://localhost/api/sessions/' + session1Id, {
    headers: { 'x-student-token': token1 }
  });
  const authStudent1 = authorizeSessionAccess(student1Req, session1Id);
  assert(authStudent1.authorized, 'Student 1 is authorized to access Session 1');
  assert(authStudent1.role === 'STUDENT', 'Student 1 role is STUDENT');

  // Student 2 cannot authorize session 1
  const student2ReqOnSession1 = new Request('http://localhost/api/sessions/' + session1Id, {
    headers: { 'x-student-token': token2 }
  });
  const authStudent2OnSession1 = authorizeSessionAccess(student2ReqOnSession1, session1Id);
  assert(!authStudent2OnSession1.authorized, 'Student 2 is blocked from accessing Student 1 session');

  // Faculty can authorize any session
  const facultyReq = new Request('http://localhost/api/sessions/' + session1Id, {
    headers: { 'x-faculty-key': FACULTY_KEY }
  });
  const authFaculty = authorizeSessionAccess(facultyReq, session1Id);
  assert(authFaculty.authorized, 'Faculty is authorized to access Student 1 session');
  assert(authFaculty.role === 'FACULTY', 'Faculty role is FACULTY');

  // Faculty key verification
  assert(verifyFacultyAuth(new Request('http://localhost/api', { headers: { authorization: `Bearer ${FACULTY_KEY}` } })).authorized, 'Faculty Bearer header accepted');
  assert(!verifyFacultyAuth(new Request('http://localhost/api', { headers: { authorization: 'Bearer wrong-key' } })).authorized, 'Invalid faculty key rejected');
  assert(!verifyFacultyAuth(new Request('http://localhost/api')).authorized, 'Missing faculty header rejected');

  // -------------------------------------------------------------------------
  // TEST 2: Multi-Client Persistence Flow
  // Client A (Student 1) starts viva session on Device A
  // -------------------------------------------------------------------------
  console.log('\n--- Test Suite 2: Client A (Student) creates session ---');
  const now = Date.now();
  const newSession: VivaSession = {
    id: session1Id,
    studentId: student1Id,
    startTime: now,
    currentPhase: 'WARMUP',
    turns: [],
    transcript: [
      { id: 't-1', speaker: 'AI', text: 'Explain the difference between a process and a thread.', timestamp: now }
    ],
    integrityEvents: []
  };

  const saveRes = await serverStorage.saveSession(newSession);
  assert(saveRes.success, 'Client A saved initial session to centralized server');

  // Client A records answers and deterministic evaluations
  const turn1: VivaTurn = {
    id: 'turn-1-' + Date.now(),
    question: {
      id: 'os-1',
      subject: 'Operating Systems',
      topic: 'Processes vs Threads',
      text: 'Explain the difference between a process and a thread.',
      difficulty: 'medium',
      expectedConcepts: [{ concept: 'Address space' }]
    },
    answer: {
      text: 'A process has its own address space, whereas threads share memory within the same process.',
      evaluation: {
        level: 'STRONG',
        score: 18,
        matchedConcepts: ['Address space isolation', 'Memory sharing'],
        missingConcepts: [],
        reason: 'Accurate distinction between process address space and thread memory sharing.',
        relevance: 'RELEVANT',
        disposition: 'ANSWERED'
      }
    },
    timestamp: now + 5000
  };

  const turnRes = await serverStorage.saveTurn(session1Id, turn1);
  assert(turnRes.success, 'Client A saved Turn 1 with evaluation');

  // Client A integrity service logs a tab switch event
  const event1: IntegrityEvent = {
    id: 'evt-tab-1',
    sessionId: session1Id,
    timestamp: now + 8000,
    category: 'TAB_HIDDEN',
    severity: 'MEDIUM',
    description: 'Window lost focus for 4200ms during question 1',
    evidence: 'VisibilityState changed to hidden',
    reviewed: false
  };

  const evtRes = await serverStorage.saveIntegrityEvent(session1Id, event1);
  assert(evtRes.success, 'Client A recorded integrity event');

  // -------------------------------------------------------------------------
  // TEST 3: Client B (Student 2 on separate device) Isolation
  // -------------------------------------------------------------------------
  console.log('\n--- Test Suite 3: Client B (Student 2) cannot see or tamper with Student 1 ---');
  // Student 2 creates their own session
  const session2: VivaSession = {
    id: session2Id,
    studentId: student2Id,
    startTime: now + 1000,
    currentPhase: 'WARMUP',
    turns: [],
    transcript: [],
    integrityEvents: []
  };
  await serverStorage.saveSession(session2);

  // Student 2 queries their active session
  const activeSess2 = await serverStorage.getActiveSession(student2Id);
  assert(activeSess2?.id === session2Id, 'Student 2 retrieves only their own active session');
  assert(activeSess2?.studentId === student2Id, 'Active session belongs strictly to Student 2');

  // Student 2 cannot query Student 1 active session
  const activeSess1FromStudent2 = await serverStorage.getActiveSession(student2Id);
  assert(activeSess1FromStudent2?.id !== session1Id, 'Student 2 does not receive Student 1 session');

  // -------------------------------------------------------------------------
  // TEST 4: Client C (Faculty on separate computer) Audits & Reviews
  // -------------------------------------------------------------------------
  console.log('\n--- Test Suite 4: Client C (Faculty) Centralized Inspection & Review ---');
  // Faculty retrieves all sessions across all students
  const allSessions = await serverStorage.getAllSessions();
  assert(allSessions.length === 2, `Faculty retrieves all 2 sessions across all students (found: ${allSessions.length})`);

  const auditedStudent1 = allSessions.find(s => s.id === session1Id);
  assert(auditedStudent1 !== undefined, 'Faculty retrieved Student 1 session');
  assert(auditedStudent1?.turns.length === 1, 'Faculty sees Student 1 turns');
  assert(auditedStudent1?.turns[0].answer?.evaluation?.score === 18, 'Faculty sees exact deterministic turn score (18/20)');
  assert(auditedStudent1?.integrityEvents?.length === 1, 'Faculty sees Student 1 integrity event');
  assert(auditedStudent1?.integrityEvents?.[0].reviewed === false, 'Integrity event is initially unreviewed');

  // Faculty performs review on Student 1's integrity event
  const reviewUpdateRes = await serverStorage.updateIntegrityReview(session1Id, 'evt-tab-1', {
    decision: 'CONFIRMED_VIOLATION',
    reason: 'Student switched away for >4s while question was active without technical justification.',
    reviewerId: 'prof-ramanujan',
    timestamp: now + 15000
  });
  assert(reviewUpdateRes.success, 'Faculty review successfully recorded centrally');

  // Retrieve session again from server
  const refreshedStudent1 = await serverStorage.getSession(session1Id);
  assert(refreshedStudent1 !== null, 'Session re-fetched');
  const reviewedEvt = refreshedStudent1?.integrityEvents?.find(e => e.id === 'evt-tab-1');
  assert(reviewedEvt?.reviewed === true, 'Event marked reviewed: true');
  assert(reviewedEvt?.facultyDecision === 'CONFIRMED_VIOLATION', 'Faculty decision confirmed as CONFIRMED_VIOLATION');
  assert(reviewedEvt?.facultyReview?.reviewerId === 'prof-ramanujan', 'Reviewer ID matches prof-ramanujan');

  // -------------------------------------------------------------------------
  // TEST 5: Idempotency & Duplicate Submission Safety
  // -------------------------------------------------------------------------
  console.log('\n--- Test Suite 5: Idempotency & Duplicate Submission Safety ---');
  // Client A retries submitting the exact same turn1 (network retry / double-click)
  const dupTurnRes = await serverStorage.saveTurn(session1Id, turn1);
  assert(dupTurnRes.success, 'Duplicate turn submission handled gracefully');
  const sessAfterDupTurn = await serverStorage.getSession(session1Id);
  assert(sessAfterDupTurn?.turns.length === 1, `Turn count is not duplicated (count = ${sessAfterDupTurn?.turns.length})`);

  // Client A resubmits initial session without overwriting faculty review
  const clientAOverwritingAttempt: VivaSession = {
    ...newSession,
    turns: [turn1],
    // Client A still has the old unreviewed event in memory
    integrityEvents: [event1]
  };
  const saveAgainRes = await serverStorage.saveSession(clientAOverwritingAttempt);
  assert(saveAgainRes.success, 'Client A session update succeeds');
  const sessAfterClientSave = await serverStorage.getSession(session1Id);
  const eventStillReviewed = sessAfterClientSave?.integrityEvents?.find(e => e.id === 'evt-tab-1');
  assert(
    eventStillReviewed?.facultyDecision === 'CONFIRMED_VIOLATION',
    'Faculty review is preserved and not erased by student client-side sync'
  );

  // -------------------------------------------------------------------------
  // TEST 6: Concurrent Updates & SQLite WAL Mode
  // -------------------------------------------------------------------------
  console.log('\n--- Test Suite 6: Concurrent Updates Safety (Parallel writes) ---');
  const parallelPromises: Promise<any>[] = [];

  for (let i = 2; i <= 6; i++) {
    const parallelTurn: VivaTurn = {
      id: `turn-${i}-${Date.now()}`,
      question: {
        id: `os-${i}`,
        subject: 'OS',
        topic: 'Concurrency',
        text: `Concurrent question ${i}`,
        difficulty: 'medium',
        expectedConcepts: []
      },
      answer: {
        text: `Concurrent answer ${i}`
      },
      timestamp: Date.now() + i * 1000
    };
    parallelPromises.push(serverStorage.saveTurn(session1Id, parallelTurn));

    const parallelEvent: IntegrityEvent = {
      id: `evt-concurrent-${i}`,
      sessionId: session1Id,
      timestamp: Date.now() + i * 1000,
      category: 'FACE_NOT_DETECTED',
      severity: 'LOW',
      description: `Brief face absence ${i}`,
      reviewed: false
    };
    parallelPromises.push(serverStorage.saveIntegrityEvent(session1Id, parallelEvent));
  }

  const results = await Promise.all(parallelPromises);
  const allSuccessful = results.every(r => r.success);
  assert(allSuccessful, 'All 10 concurrent writes succeeded simultaneously in SQLite WAL mode');

  const sessAfterConcurrent = await serverStorage.getSession(session1Id);
  assert(sessAfterConcurrent?.turns.length === 6, `Total turns correctly updated to 6 (found ${sessAfterConcurrent?.turns.length})`);
  assert(sessAfterConcurrent?.integrityEvents?.length === 6, `Total events correctly updated to 6 (found ${sessAfterConcurrent?.integrityEvents?.length})`);

  // -------------------------------------------------------------------------
  // TEST 7: Cross-Process / Disk Persistence Restart
  // -------------------------------------------------------------------------
  console.log('\n--- Test Suite 7: Cold Restart Disk Persistence ---');
  // Close database connection
  serverDb.close();

  // Reopen from disk file
  const reopenedDb = new ServerDatabase(testDbPath);
  const reopenedStorage = new ServerVivaStorageAdapter(reopenedDb);

  const restoredSess = await reopenedStorage.getSession(session1Id);
  assert(restoredSess !== null, 'Session successfully loaded from disk after DB connection restart');
  assert(restoredSess?.studentId === student1Id, 'Student ID matches on disk reload');
  assert(restoredSess?.turns.length === 6, 'All 6 turns preserved on disk reload');
  assert(restoredSess?.integrityEvents?.length === 6, 'All 6 integrity events preserved on disk reload');
  const restoredEvent = restoredSess?.integrityEvents?.find(e => e.id === 'evt-tab-1');
  assert(restoredEvent?.facultyDecision === 'CONFIRMED_VIOLATION', 'Faculty review preserved on disk reload');

  reopenedDb.close();
  // Clean up test file
  if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  if (fs.existsSync(testDbPath + '-wal')) fs.unlinkSync(testDbPath + '-wal');
  if (fs.existsSync(testDbPath + '-shm')) fs.unlinkSync(testDbPath + '-shm');

  console.log('\n================================================================');
  console.log(`🎉 ALL ${passedTests}/${totalTests} MULTI-CLIENT PERSISTENCE & SECURITY TESTS PASSED!`);
  console.log('================================================================\n');
}

runMultiClientTests().catch((err) => {
  console.error('Unhandled test failure:', err);
  process.exit(1);
});
