import assert from 'node:assert';
import { ServerDatabase } from './lib/server/db';
import { scoringService } from './lib/services/scoringService';
import { integrityPolicyService } from './lib/services/integrityPolicyService';
import { questionBank } from './lib/data/questionBank';
import {
  VivaSession,
  VivaTurn,
  DeviceAvailabilityEvent,
  TurnFacultyOverride,
} from './lib/types';

/**
 * CAMERA RECOVERY DEADLINE (20-SECOND) END-TO-END REGRESSION TEST SUITE
 * Exercises the complete lifecycle across cases A through M:
 * A. Camera lost in monitored session starts 20s recovery deadline.
 * B. Camera recovered before 20s cancels deadline and resumes safely.
 * C. Camera lost beyond 20s transitions session to terminal state on server.
 * D. Camera loss followed by page refresh preserves recovery deadline without reset/bypass.
 * E. Client answer submission after server termination is rejected.
 * F. Client attempt to resume terminated session is rejected (getActiveSession returns null).
 * G. Turn submission is rejected while camera recovery is pending.
 * H. Rapid camera failure events do not create duplicate incidents or drifting timers.
 * I. Audio-only session configured before starting works without camera and does not terminate.
 * J. Monitored session cannot switch to audio-only mode to evade recovery deadline.
 * K. Previously collected evidence, transcripts, turns, and scores are preserved for faculty review.
 * L. Microphone failure continues to follow its separate recovery policy.
 * M. Multiple-face detection, scoring, and faculty review remain fully functional.
 */
async function runEndToEndCameraRecoveryTests() {
  console.log('================================================================');
  console.log('RUNNING 20-SECOND CAMERA RECOVERY DEADLINE END-TO-END REGRESSION');
  console.log('================================================================\n');

  const db = new ServerDatabase(':memory:');

  // =====================================================================
  // CASE A: Camera is lost in a monitored session: recovery countdown starts
  // =====================================================================
  console.log('--- CASE A: Camera lost in monitored session starts 20s recovery deadline ---');
  const sessAId = `sess-case-a-${Date.now()}`;
  const nowA = Date.now();
  const sessionA: VivaSession = {
    id: sessAId,
    studentId: 'student-case-a',
    startTime: nowA,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  };
  db.saveSession(sessionA);

  const camLostEventA: DeviceAvailabilityEvent = {
    id: `dev-a-1`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'track_ended',
    timestamp: nowA,
  };
  const devResA = db.saveDeviceEvent(sessAId, camLostEventA);
  assert.strictEqual(devResA.success, true, 'saveDeviceEvent should succeed');
  assert.ok(devResA.data?.recoveryDeadline, 'Recovery deadline should be set');
  const diffA = (devResA.data?.recoveryDeadline || 0) - nowA;
  assert.ok(diffA >= 19000 && diffA <= 21000, `Recovery deadline should be ~20s in future, got ${diffA}ms`);

  const fetchedA = db.getSession(sessAId);
  assert.ok(fetchedA);
  assert.strictEqual(fetchedA.status, 'IN_PROGRESS');
  assert.strictEqual(fetchedA.cameraRequired, true, 'Camera should be recorded as required');
  assert.strictEqual(fetchedA.recoveryDeadline, devResA.data?.recoveryDeadline);
  assert.strictEqual(fetchedA.terminatedDevice, 'camera');
  console.log('✓ PASS: Case A — 20-second recovery deadline established for monitored session.\n');

  // =====================================================================
  // CASE B: Camera recovers before 20s: session resumes and termination is cancelled
  // =====================================================================
  console.log('--- CASE B: Camera recovers before 20s: cancels pending termination and resumes ---');
  const camRestoredEventB: DeviceAvailabilityEvent = {
    id: `dev-a-2`,
    device: 'camera',
    status: 'RESTORED',
    reason: 'reconnected',
    timestamp: nowA + 5000,
  };
  const devResB = db.saveDeviceEvent(sessAId, camRestoredEventB);
  assert.strictEqual(devResB.success, true);
  assert.strictEqual(devResB.data?.recoveryDeadline, null, 'Recovery deadline must be cleared');

  const fetchedB = db.getSession(sessAId);
  assert.ok(fetchedB);
  assert.strictEqual(fetchedB.status, 'IN_PROGRESS', 'Session must remain IN_PROGRESS');
  assert.strictEqual(fetchedB.recoveryDeadline, null, 'Persisted deadline must be cleared');
  assert.strictEqual(fetchedB.terminatedDevice, undefined, 'Terminated device must be cleared');
  console.log('✓ PASS: Case B — Pending termination successfully cancelled upon recovery.\n');

  // =====================================================================
  // CASE C: Camera stays unavailable beyond 20s: session becomes terminal on server
  // =====================================================================
  console.log('--- CASE C: Camera stays unavailable beyond 20s: session terminates on server ---');
  const sessCId = `sess-case-c-${Date.now()}`;
  const nowC = Date.now();
  const sessionC: VivaSession = {
    id: sessCId,
    studentId: 'student-case-c',
    startTime: nowC - 30000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  };
  db.saveSession(sessionC);

  // Set recovery deadline in the past (e.g. 25 seconds ago)
  const pastDeadline = nowC - 5000;
  (db as any).db.prepare('UPDATE sessions SET recovery_deadline = ?, terminated_device = ?, termination_reason = ? WHERE id = ?')
    .run(pastDeadline, 'camera', 'Continuous 20-second recovery window elapsed without camera restoration.', sessCId);

  // Calling getSession should trigger server-side authoritative termination
  const fetchedC = db.getSession(sessCId);
  assert.ok(fetchedC);
  assert.strictEqual(fetchedC.status, 'TERMINATED', 'Expired recovery deadline must transition status to TERMINATED');
  assert.strictEqual(fetchedC.currentPhase, 'COMPLETE', 'Terminated session phase must be COMPLETE');
  assert.ok(fetchedC.terminationReason?.includes('20-second recovery window elapsed'), 'Termination reason must be recorded neutrally');
  assert.strictEqual(fetchedC.terminatedDevice, 'camera');
  assert.strictEqual(fetchedC.mandatoryReview, true, 'Terminated session must require mandatory review');
  assert.strictEqual(fetchedC.enforcementStage, 'TERMINATED');
  console.log('✓ PASS: Case C — Server persisted terminal state when recovery deadline elapsed.\n');

  // =====================================================================
  // CASE D: Camera loss followed by page refresh: deadline is not reset or bypassed
  // =====================================================================
  console.log('--- CASE D: Page refresh does not reset or bypass recovery deadline ---');
  const sessDId = `sess-case-d-${Date.now()}`;
  const nowD = Date.now();
  const sessionD: VivaSession = {
    id: sessDId,
    studentId: 'student-case-d',
    startTime: nowD,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  };
  db.saveSession(sessionD);

  const devResD1 = db.saveDeviceEvent(sessDId, {
    id: 'dev-d-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'track_ended',
    timestamp: nowD,
  });
  const initialDeadline = devResD1.data?.recoveryDeadline;
  assert.ok(initialDeadline);

  // Simulate client refreshing the page 5 seconds later
  const refreshedSession = db.getSession(sessDId);
  assert.ok(refreshedSession);
  assert.strictEqual(refreshedSession.recoveryDeadline, initialDeadline, 'Deadline must not change on refresh');
  assert.strictEqual(refreshedSession.cameraRequired, true, 'cameraRequired must survive refresh');

  // If client refreshes after deadline has elapsed (e.g. 21 seconds later)
  (db as any).db.prepare('UPDATE sessions SET recovery_deadline = ? WHERE id = ?')
    .run(Date.now() - 1000, sessDId);

  const lateRefreshSession = db.getSession(sessDId);
  assert.ok(lateRefreshSession);
  assert.strictEqual(lateRefreshSession.status, 'TERMINATED', 'Late refresh must immediately resolve to TERMINATED');
  console.log('✓ PASS: Case D — Recovery deadline is preserved across reloads and cannot be bypassed.\n');

  // =====================================================================
  // CASE E: Client tries to submit an answer after server termination: rejected
  // =====================================================================
  console.log('--- CASE E: Answer submission on terminated session is rejected ---');
  const turnE: VivaTurn = {
    id: `turn-e-1`,
    question: questionBank[0],
    answer: {
      text: 'This is a late attempt to answer after termination.',
    },
    timestamp: Date.now(),
    phase: 'WARMUP',
  };

  const turnResE = db.saveTurn(sessCId, turnE);
  assert.strictEqual(turnResE.success, false, 'saveTurn must fail on terminated session');
  assert.ok(turnResE.error?.toLowerCase().includes('terminated'), `Error should mention terminated, got: ${turnResE.error}`);
  console.log('✓ PASS: Case E — Post-termination answer submission properly rejected by server.\n');

  // =====================================================================
  // CASE F: Client attempts to resume a terminated session: rejected
  // =====================================================================
  console.log('--- CASE F: Terminated session cannot be resumed or resurrected ---');
  const activeSessF = db.getActiveSession('student-case-c');
  assert.strictEqual(activeSessF, null, 'getActiveSession must return null for terminated session');

  // Attempt stale client saveSession with IN_PROGRESS
  const staleSave = db.saveSession({
    ...fetchedC,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
  });
  assert.strictEqual(staleSave.success, true);
  const reloadedF = db.getSession(sessCId);
  assert.strictEqual(reloadedF?.status, 'TERMINATED', 'Server must refuse to revert TERMINATED status');
  console.log('✓ PASS: Case F — Client cannot resurrect a terminated session.\n');

  // =====================================================================
  // CASE G: No-speech auto-submit cannot submit while camera recovery is pending
  // =====================================================================
  console.log('--- CASE G: Turn submission rejected while camera recovery is pending ---');
  const sessGId = `sess-case-g-${Date.now()}`;
  const nowG = Date.now();
  const sessionG: VivaSession = {
    id: sessGId,
    studentId: 'student-case-g',
    startTime: nowG,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  };
  db.saveSession(sessionG);

  db.saveDeviceEvent(sessGId, {
    id: 'dev-g-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'track_ended',
    timestamp: nowG,
  });

  const turnG: VivaTurn = {
    id: `turn-g-1`,
    question: questionBank[0],
    answer: {
      text: 'Auto-submitted answer during camera blackout.',
    },
    timestamp: nowG + 5000,
    phase: 'WARMUP',
  };

  const turnResG = db.saveTurn(sessGId, turnG);
  assert.strictEqual(turnResG.success, false, 'saveTurn must reject submissions while recovery is pending');
  assert.ok(turnResG.error?.toLowerCase().includes('pending'), `Error must mention pending recovery, got: ${turnResG.error}`);
  console.log('✓ PASS: Case G — Turn submission safely paused and rejected during recovery window.\n');

  // =====================================================================
  // CASE H: Camera failure does not create duplicate incidents or drifting timers
  // =====================================================================
  console.log('--- CASE H: Rapid duplicate camera events do not drift timer or duplicate ---');
  const sessHId = `sess-case-h-${Date.now()}`;
  const nowH = Date.now();
  db.saveSession({
    id: sessHId,
    studentId: 'student-case-h',
    startTime: nowH,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  });

  const eventH1 = db.saveDeviceEvent(sessHId, {
    id: 'dev-h-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'track_ended',
    timestamp: nowH,
  });
  const firstDeadline = eventH1.data?.recoveryDeadline;

  // Rapid second event 500ms later with same parameters
  const eventH2 = db.saveDeviceEvent(sessHId, {
    id: 'dev-h-2',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'track_ended',
    timestamp: nowH + 500,
  });

  assert.strictEqual(eventH2.data?.recoveryDeadline, firstDeadline, 'Recovery deadline must not drift or reset');
  const loadedH = db.getSession(sessHId);
  assert.strictEqual(loadedH?.deviceHistory?.length, 1, 'Duplicate event within 3s must be deduplicated');
  console.log('✓ PASS: Case H — Rapid camera events deduplicated; deadline remains pinned.\n');

  // =====================================================================
  // CASE I: Audio-only session configured before starting works without a camera
  // =====================================================================
  console.log('--- CASE I: Audio-only session does not receive camera-failure termination ---');
  const sessIId = `sess-case-i-${Date.now()}`;
  const nowI = Date.now();
  db.saveSession({
    id: sessIId,
    studentId: 'student-case-i',
    startTime: nowI,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: false, // Explicitly audio-only viva
  });

  // Emitting camera unavailable on audio-only viva should NOT set a recovery deadline
  const devResI = db.saveDeviceEvent(sessIId, {
    id: 'dev-i-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'no_camera_consented',
    timestamp: nowI,
  });

  assert.strictEqual(devResI.data?.recoveryDeadline, null, 'Audio-only viva must not have camera recovery deadline');
  const loadedI = db.getSession(sessIId);
  assert.strictEqual(loadedI?.recoveryDeadline, null);
  assert.strictEqual(loadedI?.status, 'IN_PROGRESS');

  // Submitting turn on audio-only session must succeed
  const turnI: VivaTurn = {
    id: 'turn-i-1',
    question: questionBank[0],
    answer: {
      text: 'Operating system processes manage resources and memory.',
    },
    timestamp: nowI + 1000,
    phase: 'WARMUP',
  };
  const turnResI = db.saveTurn(sessIId, turnI);
  assert.strictEqual(turnResI.success, true, 'Audio-only session accepts turns without camera');
  console.log('✓ PASS: Case I — Audio-only session operates cleanly without camera monitoring.\n');

  // =====================================================================
  // CASE J: Monitored session cannot switch to audio-only mode to evade recovery
  // =====================================================================
  console.log('--- CASE J: Monitored session cannot evade recovery by switching to audio-only ---');
  const sessJId = `sess-case-j-${Date.now()}`;
  const nowJ = Date.now();
  db.saveSession({
    id: sessJId,
    studentId: 'student-case-j',
    startTime: nowJ,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  });

  // Set recovery deadline
  db.saveDeviceEvent(sessJId, {
    id: 'dev-j-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'student_disabled_camera',
    timestamp: nowJ,
  });

  // Student attempts to overwrite session with cameraRequired: false
  db.saveSession({
    ...db.getSession(sessJId)!,
    cameraRequired: false,
  });

  const loadedJ = db.getSession(sessJId);
  assert.strictEqual(loadedJ?.cameraRequired, true, 'Authoritative camera_required must remain true');
  assert.ok(loadedJ?.recoveryDeadline, 'Recovery deadline must still be active');
  console.log('✓ PASS: Case J — Monitored session cannot evade recovery by spoofing audio-only mode.\n');

  // =====================================================================
  // CASE K: Previously collected evidence remains available after termination
  // =====================================================================
  console.log('--- CASE K: Previously collected evidence preserved after termination ---');
  const sessKId = `sess-case-k-${Date.now()}`;
  const nowK = Date.now();
  db.saveSession({
    id: sessKId,
    studentId: 'student-case-k',
    startTime: nowK - 60000,
    status: 'IN_PROGRESS',
    currentPhase: 'FUNDAMENTALS',
    activeQuestion: questionBank[1],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: true,
  });

  // Save 2 valid completed turns
  const turnK1: VivaTurn = {
    id: 'turn-k-1',
    question: questionBank[0],
    answer: {
      text: 'A process is an instance of a program in execution containing program counter and registers.',
      evaluation: { score: 4, feedback: 'Strong concept explanation', rubricScores: { conceptual: 4, depth: 3, problemSolving: 4, practicalKnowledge: 4, communication: 4 } },
    },
    timestamp: nowK - 50000,
    phase: 'WARMUP',
  };
  const turnK2: VivaTurn = {
    id: 'turn-k-2',
    question: questionBank[1],
    answer: {
      text: 'Paging divides memory into fixed-size pages and frames to eliminate external fragmentation.',
      evaluation: { score: 5, feedback: 'Excellent memory management answer', rubricScores: { conceptual: 5, depth: 5, problemSolving: 4, practicalKnowledge: 4, communication: 5 } },
    },
    timestamp: nowK - 30000,
    phase: 'FUNDAMENTALS',
  };
  db.saveTurn(sessKId, turnK1);
  db.saveTurn(sessKId, turnK2);

  // Terminate session due to camera failure
  db.terminateSession(sessKId, 'Continuous 20-second recovery window elapsed without camera restoration.', 'camera');

  const loadedK = db.getSession(sessKId);
  assert.ok(loadedK);
  assert.strictEqual(loadedK.status, 'TERMINATED');
  assert.strictEqual(loadedK.turns.length, 2, 'All completed turns must be preserved');
  assert.strictEqual(loadedK.turns[0].answer?.text, turnK1.answer?.text);
  assert.strictEqual(loadedK.turns[1].answer?.text, turnK2.answer?.text);
  assert.strictEqual(loadedK.mandatoryReview, true, 'Mandatory review required for terminated session');
  assert.ok(loadedK.score, 'Provisional score should be calculated from answered questions');
  assert.strictEqual(loadedK.score?.isProvisional, true, 'Score must be flagged as provisional');
  assert.ok(loadedK.score?.provisionalReason, 'Provisional reason must be recorded');

  // Verify visible in faculty list
  const allSessions = db.getAllSessions();
  const facultyView = allSessions.find(s => s.id === sessKId);
  assert.ok(facultyView, 'Session must be visible to faculty');
  assert.strictEqual(facultyView?.status, 'TERMINATED');
  assert.strictEqual(facultyView?.mandatoryReview, true);
  console.log('✓ PASS: Case K — All academic evidence and provisional score preserved for faculty review.\n');

  // =====================================================================
  // CASE L: Microphone failure continues to follow its separate recovery policy
  // =====================================================================
  console.log('--- CASE L: Microphone failure policy remains independently functional ---');
  const sessLId = `sess-case-l-${Date.now()}`;
  const nowL = Date.now();
  db.saveSession({
    id: sessLId,
    studentId: 'student-case-l',
    startTime: nowL,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: questionBank[0],
    turns: [],
    transcript: [],
    integrityEvents: [],
    deviceHistory: [],
    cameraRequired: false, // Even audio-only sessions require microphone
  });

  const micLost = db.saveDeviceEvent(sessLId, {
    id: 'dev-l-1',
    device: 'microphone',
    status: 'UNAVAILABLE',
    reason: 'track_muted',
    timestamp: nowL,
  });
  assert.ok(micLost.data?.recoveryDeadline, 'Microphone failure must establish recovery deadline');

  const micRestored = db.saveDeviceEvent(sessLId, {
    id: 'dev-l-2',
    device: 'microphone',
    status: 'RESTORED',
    reason: 'track_unmuted',
    timestamp: nowL + 3000,
  });
  assert.strictEqual(micRestored.data?.recoveryDeadline, null, 'Microphone recovery clears deadline');
  console.log('✓ PASS: Case L — Microphone recovery lifecycle independently verified.\n');

  // =====================================================================
  // CASE M: Existing multiple-face detection, scoring, and faculty overrides intact
  // =====================================================================
  console.log('--- CASE M: Multiple-face detection, scoring, and faculty review intact ---');
  const evalNormal = integrityPolicyService.evaluatePolicy({
    integrityEvents: [],
    status: 'IN_PROGRESS',
  });
  assert.strictEqual(evalNormal.stage, 'NORMAL');

  const evalFirstWarning = integrityPolicyService.evaluatePolicy({
    integrityEvents: [
      {
        id: 'evt-m-1',
        sessionId: 'sess-m',
        timestamp: Date.now(),
        category: 'MULTIPLE_FACES_DETECTED',
        severity: 'HIGH',
        description: '2 faces detected simultaneously',
      },
    ],
    status: 'IN_PROGRESS',
  });
  assert.strictEqual(evalFirstWarning.stage, 'FIRST_WARNING');

  const evalMultipleFaces = integrityPolicyService.evaluatePolicy({
    integrityEvents: [
      {
        id: 'evt-m-1',
        sessionId: 'sess-m',
        timestamp: Date.now() - 5000,
        category: 'MULTIPLE_FACES_DETECTED',
        severity: 'HIGH',
        description: '2 faces detected simultaneously',
      },
      {
        id: 'evt-m-2',
        sessionId: 'sess-m',
        timestamp: Date.now(),
        category: 'TAB_HIDDEN',
        severity: 'MEDIUM',
        description: 'Browser tab switched',
      },
    ],
    status: 'IN_PROGRESS',
  });
  assert.strictEqual(evalMultipleFaces.stage, 'FINAL_WARNING');
  assert.strictEqual(evalMultipleFaces.mandatoryReview, true);

  // Faculty override on turn
  const override: TurnFacultyOverride = {
    overriddenScore: 5,
    reason: 'Demonstrated superior depth in response',
    timestamp: Date.now(),
    facultyId: 'faculty-audit-1',
  };
  const ovRes = db.saveTurnFacultyOverride(sessKId, 'turn-k-1', override);
  assert.strictEqual(ovRes.success, true);
  const updatedK = db.getSession(sessKId);
  assert.strictEqual(updatedK?.turns[0].facultyOverride?.overriddenScore, 5);
  console.log('✓ PASS: Case M — Existing integrity policy, scoring, and faculty overrides unaffected.\n');

  console.log('================================================================');
  console.log('🎉 ALL CASES (A through M) PASSED SUCCESSFULLY!');
  console.log('================================================================\n');
}

runEndToEndCameraRecoveryTests().catch(err => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
