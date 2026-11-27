import assert from 'node:assert';
import { ServerDatabase } from './lib/server/db';
import { faceDetectionService } from './lib/services/faceDetectionService';
import { integrityPolicyService } from './lib/services/integrityPolicyService';
import { scoringService } from './lib/services/scoringService';
import { questionBank } from './lib/data/questionBank';
import {
  VivaSession,
  VivaTurn,
  DeviceAvailabilityEvent,
  IntegrityEvent,
} from './lib/types';

/**
 * REGRESSION SUITE: CAMERA RECOVERY DEADLINE 20-SECOND BROWSER SCENARIO FIX
 * 
 * Verifies all 10 core requirements:
 * 1. Camera is working, then the required camera becomes OFF (recovery window initiated).
 * 2. The session remains recoverable before 20 seconds.
 * 3. The deadline expires without camera restoration.
 * 4. The session transitions to TERMINATED in persistent storage with authoritative neutral reason.
 * 5. Answer submission after termination is rejected server-side.
 * 6. Resuming or getting an active session after termination is rejected (returns null).
 * 7. Restoring the camera before the deadline cancels recovery correctly.
 * 8. React re-renders, routine saves, and duplicate device events do not extend or cancel the deadline incorrectly.
 * 9. Ordinary face-detection fluctuations (absence, brief look-away) do not trigger device-failure termination.
 * 10. Refreshing the page or reloading does not reset an active server-side recovery deadline.
 */
async function runCameraRecoveryDeadline20sFixTests() {
  console.log('================================================================');
  console.log('TESTING CAMERA 20-SECOND RECOVERY DEADLINE & BROWSER FIXES');
  console.log('================================================================\n');

  const db = new ServerDatabase(':memory:');
  const studentId = 'student-test-recovery-20s';

  // -------------------------------------------------------------------------
  // TEST 1: Camera working -> required camera becomes OFF initiates 20s recovery deadline
  // -------------------------------------------------------------------------
  console.log('--- TEST 1: Required camera becomes OFF initiates 20-second recovery deadline ---');
  const now = Date.now();
  const session1Id = `sess-rec-1-${now}`;
  const initialSession1: VivaSession = {
    id: session1Id,
    studentId,
    startTime: now - 60000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    cameraRequired: true,
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    activeQuestion: questionBank[0],
  };
  db.saveSession(initialSession1);

  const offEvent: DeviceAvailabilityEvent = {
    id: `dev-off-${now}`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: now,
    details: 'Camera disabled by student',
  };
  const offRes = db.saveDeviceEvent(session1Id, offEvent);
  assert.strictEqual(offRes.success, true);
  assert.ok(offRes.data?.recoveryDeadline, 'A recovery deadline must be established');
  const deadlineDiff = (offRes.data?.recoveryDeadline || 0) - now;
  assert.ok(deadlineDiff >= 19000 && deadlineDiff <= 21000, `Deadline should be ~20s, got ${deadlineDiff}ms`);

  const loadedSession1 = db.getSession(session1Id);
  assert.ok(loadedSession1);
  assert.strictEqual(loadedSession1.recoveryDeadline, offRes.data?.recoveryDeadline);
  assert.strictEqual(loadedSession1.terminatedDevice, 'camera');
  console.log('✓ PASS: Test 1 — 20-second recovery deadline established upon Camera OFF.\n');

  // -------------------------------------------------------------------------
  // TEST 2: Session remains recoverable before 20 seconds (turns rejected while pending, status IN_PROGRESS)
  // -------------------------------------------------------------------------
  console.log('--- TEST 2: Session remains recoverable before 20 seconds ---');
  assert.strictEqual(loadedSession1.status, 'IN_PROGRESS', 'Session must remain IN_PROGRESS before deadline elapses');
  // Attempting to submit a turn while recovery is pending must be rejected to prevent answering while camera is off
  const pendingTurn: VivaTurn = {
    id: `turn-pending-${now}`,
    question: questionBank[0],
    answer: { text: 'Attempting to answer while camera is down' },
    timestamp: now + 5000,
    phase: 'WARMUP',
  };
  const turnPendingRes = db.saveTurn(session1Id, pendingTurn);
  assert.strictEqual(turnPendingRes.success, false, 'Turn submission must be paused while recovery is pending');
  assert.ok(turnPendingRes.error?.toLowerCase().includes('pending'), 'Error cites pending recovery');
  console.log('✓ PASS: Test 2 — Session is recoverable but pauses answer submission during window.\n');

  // -------------------------------------------------------------------------
  // TEST 3 & 4: Deadline expires without restoration -> TERMINATED in persistent storage
  // -------------------------------------------------------------------------
  console.log('--- TEST 3 & 4: Recovery deadline expires -> TERMINATED in persistent storage ---');
  // Simulate 21 seconds elapsing by deterministically updating recovery deadline to past
  const expiredDeadline = now - 1000;
  (db as any).db.prepare('UPDATE sessions SET recovery_deadline = ? WHERE id = ?').run(expiredDeadline, session1Id);

  // Authoritative getSession enforces deadline expiration
  const terminatedSession = db.getSession(session1Id);
  assert.ok(terminatedSession);
  assert.strictEqual(terminatedSession.status, 'TERMINATED', 'Status must be TERMINATED after deadline expires');
  assert.strictEqual(terminatedSession.currentPhase, 'COMPLETE', 'Phase must transition to COMPLETE');
  assert.strictEqual(terminatedSession.recoveryDeadline, null, 'Recovery deadline is cleared once terminated');
  assert.strictEqual(terminatedSession.terminatedDevice, 'camera', 'Terminated device recorded as camera');
  assert.ok(terminatedSession.terminationReason?.includes('20-second recovery window elapsed'), 'Cites 20-second recovery window');
  assert.strictEqual(terminatedSession.mandatoryReview, true, 'Terminated session flagged for mandatory review');
  console.log('✓ PASS: Tests 3 & 4 — Expired deadline persists TERMINATED status in database.\n');

  // -------------------------------------------------------------------------
  // TEST 5: Answer submission after termination is rejected
  // -------------------------------------------------------------------------
  console.log('--- TEST 5: Answer submission after termination is rejected ---');
  const postTermTurn: VivaTurn = {
    id: `turn-post-term-${now}`,
    question: questionBank[0],
    answer: { text: 'Answer attempt after session was terminated' },
    timestamp: Date.now(),
    phase: 'WARMUP',
  };
  const postTermRes = db.saveTurn(session1Id, postTermTurn);
  assert.strictEqual(postTermRes.success, false, 'saveTurn must fail after termination');
  assert.ok(postTermRes.error?.toLowerCase().includes('terminated'), 'Rejection error explains session is terminated');
  console.log('✓ PASS: Test 5 — Answer submission rejected after termination.\n');

  // -------------------------------------------------------------------------
  // TEST 6: Resume after termination is rejected (getActiveSession returns null)
  // -------------------------------------------------------------------------
  console.log('--- TEST 6: Resuming terminated session is rejected ---');
  const activeSessAfterTerm = db.getActiveSession(studentId);
  assert.strictEqual(activeSessAfterTerm, null, 'getActiveSession must return null for terminated session');
  console.log('✓ PASS: Test 6 — Resumption of terminated session rejected.\n');

  // -------------------------------------------------------------------------
  // TEST 7: Restoring the camera before deadline cancels recovery correctly
  // -------------------------------------------------------------------------
  console.log('--- TEST 7: Restoring camera before deadline cancels recovery ---');
  const session2Id = `sess-rec-2-${now}`;
  const session2: VivaSession = {
    id: session2Id,
    studentId: 'student-restore-test',
    startTime: now - 30000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    cameraRequired: true,
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    activeQuestion: questionBank[0],
  };
  db.saveSession(session2);

  db.saveDeviceEvent(session2Id, {
    id: `dev-unavail-2`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'HARDWARE_DISCONNECTED',
    timestamp: now,
  });
  const beforeRestore = db.getSession(session2Id);
  assert.ok(beforeRestore?.recoveryDeadline, 'Deadline active before restore');

  const restoreRes = db.saveDeviceEvent(session2Id, {
    id: `dev-restored-2`,
    device: 'camera',
    status: 'RESTORED',
    reason: 'RECOVERED',
    timestamp: now + 5000,
  });
  assert.strictEqual(restoreRes.success, true);
  assert.strictEqual(restoreRes.data?.recoveryDeadline, null, 'Deadline cleared in response');

  const afterRestore = db.getSession(session2Id);
  assert.ok(afterRestore);
  assert.strictEqual(afterRestore.status, 'IN_PROGRESS', 'Session continues active IN_PROGRESS');
  assert.strictEqual(afterRestore.recoveryDeadline, null, 'Recovery deadline is null in DB');
  assert.strictEqual(afterRestore.terminatedDevice, undefined, 'Terminated device cleared');
  console.log('✓ PASS: Test 7 — Genuine camera restoration clears recovery deadline.\n');

  // -------------------------------------------------------------------------
  // TEST 8: React re-renders and duplicate device events do not extend or cancel deadline
  // -------------------------------------------------------------------------
  console.log('--- TEST 8: Routine session saves and duplicate events do not extend or erase deadline ---');
  const session3Id = `sess-rec-3-${now}`;
  const session3: VivaSession = {
    id: session3Id,
    studentId: 'student-dup-test',
    startTime: now - 40000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    cameraRequired: true,
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    activeQuestion: questionBank[0],
  };
  db.saveSession(session3);

  const devEventInitial = db.saveDeviceEvent(session3Id, {
    id: `dev-initial-3`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: now,
  });
  const originalDeadline = devEventInitial.data?.recoveryDeadline!;
  assert.ok(originalDeadline);

  // 1. Simulate duplicate unavailable event (e.g. repeated callback or React effect re-run)
  const dupEventRes = db.saveDeviceEvent(session3Id, {
    id: `dev-dup-3`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: now + 1000,
  });
  assert.strictEqual(dupEventRes.data?.recoveryDeadline, originalDeadline, 'Subsequent unavailable events do not push back deadline');

  // 2. Simulate client background saveSession (e.g. syncPhaseAndTimer or addTranscript)
  // where recoveryDeadline is undefined in the incoming payload
  const routineUpdate: VivaSession = {
    ...session3,
    transcript: [{ id: 'tr-1', speaker: 'AI', text: 'Please answer.', timestamp: now + 2000 }],
    // recoveryDeadline is omitted/undefined here
  };
  db.saveSession(routineUpdate);

  const checkAfterRoutineSave = db.getSession(session3Id);
  assert.strictEqual(
    checkAfterRoutineSave?.recoveryDeadline,
    originalDeadline,
    'Authoritative server recovery deadline is NOT erased or clobbered to null by routine client saves'
  );
  console.log('✓ PASS: Test 8 — Deadline remains securely anchored without drift or accidental erasure.\n');

  // -------------------------------------------------------------------------
  // TEST 9: Ordinary face-detection fluctuation does not trigger device-failure termination
  // -------------------------------------------------------------------------
  console.log('--- TEST 9: Face absence fluctuation triggers non-punitive integrity notice, NOT device failure ---');
  const session4Id = `sess-rec-4-${now}`;
  const session4: VivaSession = {
    id: session4Id,
    studentId: 'student-face-fluct-test',
    startTime: now - 20000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    cameraRequired: true,
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    activeQuestion: questionBank[0],
  };
  db.saveSession(session4);

  // Record FACE_NOT_DETECTED event
  const faceAbsenceEvent: IntegrityEvent = {
    id: `evt-face-absence-${now}`,
    category: 'FACE_NOT_DETECTED',
    timestamp: now,
    durationMs: 5200,
    severity: 'MEDIUM',
    description: 'Face absent for 5.2s',
  };
  db.saveIntegrityEvent(session4Id, faceAbsenceEvent);

  const sessionAfterFace = db.getSession(session4Id);
  assert.ok(sessionAfterFace);
  assert.strictEqual(sessionAfterFace.status, 'IN_PROGRESS', 'Session must remain IN_PROGRESS during face fluctuation');
  assert.strictEqual(sessionAfterFace.recoveryDeadline, null, 'Face fluctuation does NOT start 20s device recovery deadline');
  assert.strictEqual(sessionAfterFace.enforcementStage, 'FIRST_WARNING', 'Enforcement stage progresses to FIRST_WARNING without terminating');
  console.log('✓ PASS: Test 9 — Harmless face absence does not trigger device termination.\n');

  // -------------------------------------------------------------------------
  // TEST 10: Refreshing the page preserves an active recovery deadline
  // -------------------------------------------------------------------------
  console.log('--- TEST 10: Page refresh preserves recovery deadline without reset or bypass ---');
  const session5Id = `sess-rec-5-${now}`;
  const session5: VivaSession = {
    id: session5Id,
    studentId: 'student-refresh-test',
    startTime: now - 15000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    cameraRequired: true,
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    activeQuestion: questionBank[0],
  };
  db.saveSession(session5);

  const devEvent5 = db.saveDeviceEvent(session5Id, {
    id: `dev-loss-5`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: now,
  });
  const deadline5 = devEvent5.data?.recoveryDeadline!;
  assert.ok(deadline5);

  // Client simulates page reload 6 seconds later
  const refreshedSession = db.getSession(session5Id);
  assert.ok(refreshedSession);
  assert.strictEqual(refreshedSession.recoveryDeadline, deadline5, 'Recovery deadline is preserved across reloads');
  assert.strictEqual(refreshedSession.cameraRequired, true, 'cameraRequired preserved');
  assert.strictEqual(refreshedSession.status, 'IN_PROGRESS', 'Session remains in recovery window');

  // If reload happens after deadline expires (22 seconds later):
  (db as any).db.prepare('UPDATE sessions SET recovery_deadline = ? WHERE id = ?').run(Date.now() - 2000, session5Id);
  const lateReloadSession = db.getSession(session5Id);
  assert.ok(lateReloadSession);
  assert.strictEqual(lateReloadSession.status, 'TERMINATED', 'Expired session on refresh immediately resolves to TERMINATED');
  console.log('✓ PASS: Test 10 — Recovery deadline is preserved across reloads and cannot be bypassed.\n');

  console.log('================================================================');
  console.log('🎉 ALL 10 CAMERA 20-SECOND RECOVERY DEADLINE REGRESSION TESTS PASSED!');
  console.log('================================================================');
}

runCameraRecoveryDeadline20sFixTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
