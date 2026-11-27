import assert from 'node:assert';
import { integrityPolicyService } from './lib/services/integrityPolicyService';
import { serverVivaStorage } from './lib/server/sessionStorageServer';
import { scoringService } from './lib/services/scoringService';
import { questionBank } from './lib/data/questionBank';
import {
  VivaSession,
  IntegrityEvent,
  DeviceAvailabilityEvent,
  SessionFacultyDecision,
  VivaTurn,
} from './lib/types';

async function runTests() {
  console.log('=== STRICT ACADEMIC INTEGRITY ENFORCEMENT TEST SUITE ===\n');

  // -------------------------------------------------------------
  // Test 1: Unified Integrity Policy Counter & Graduated Enforcement
  // -------------------------------------------------------------
  console.log('[Test 1] First, second, and third distinct combined incidents');
  {
    const baseSession: VivaSession = {
      id: 'test-sess-1',
      studentId: 'student-test-1',
      startTime: Date.now(),
      currentPhase: 'WARMUP',
      transcript: [],
      turns: [],
      integrityEvents: [],
      status: 'ACTIVE',
    };

    // 0 incidents -> NORMAL
    const eval0 = integrityPolicyService.evaluatePolicy(baseSession);
    assert.strictEqual(eval0.stage, 'NORMAL');
    assert.strictEqual(eval0.incidentCount, 0);
    assert.strictEqual(eval0.mandatoryReview, false);

    // 1st incident: TAB_HIDDEN -> FIRST_WARNING
    const evt1: IntegrityEvent = {
      id: 'evt-1',
      timestamp: Date.now(),
      category: 'TAB_HIDDEN',
      severity: 'MEDIUM',
      description: 'Tab hidden for 3.2s',
      reviewed: false,
    };
    const sessionWith1 = { ...baseSession, integrityEvents: [evt1] };
    const eval1 = integrityPolicyService.evaluatePolicy(sessionWith1);
    assert.strictEqual(eval1.stage, 'FIRST_WARNING');
    assert.strictEqual(eval1.incidentCount, 1);
    assert.strictEqual(eval1.mandatoryReview, false);
    assert(eval1.warningMessage?.includes('TAB_HIDDEN'));
    assert(eval1.correctiveAction?.includes('keep this viva window active'));

    // 2nd incident across combined categories: FACE_NOT_DETECTED -> FINAL_WARNING, mandatoryReview = true
    const evt2: IntegrityEvent = {
      id: 'evt-2',
      timestamp: Date.now() + 5000,
      category: 'FACE_NOT_DETECTED',
      severity: 'HIGH',
      description: 'Face not detected for 5.0s',
      reviewed: false,
    };
    const sessionWith2 = { ...baseSession, integrityEvents: [evt1, evt2] };
    const eval2 = integrityPolicyService.evaluatePolicy(sessionWith2);
    assert.strictEqual(eval2.stage, 'FINAL_WARNING');
    assert.strictEqual(eval2.incidentCount, 2);
    assert.strictEqual(eval2.mandatoryReview, true);
    assert(eval2.categoriesInvolved.includes('TAB_HIDDEN'));
    assert(eval2.categoriesInvolved.includes('FACE_NOT_DETECTED'));
    assert(eval2.escalationReason?.includes('Accumulated 2 incidents'));

    // 3rd incident: MULTIPLE_FACES_DETECTED -> FLAGGED_FOR_REVIEW
    const evt3: IntegrityEvent = {
      id: 'evt-3',
      timestamp: Date.now() + 10000,
      category: 'MULTIPLE_FACES_DETECTED',
      severity: 'HIGH',
      description: 'Multiple faces detected',
      reviewed: false,
    };
    const sessionWith3 = { ...baseSession, integrityEvents: [evt1, evt2, evt3] };
    const eval3 = integrityPolicyService.evaluatePolicy(sessionWith3);
    assert.strictEqual(eval3.stage, 'FLAGGED_FOR_REVIEW');
    assert.strictEqual(eval3.incidentCount, 3);
    assert.strictEqual(eval3.mandatoryReview, true);
    assert(eval3.categoriesInvolved.includes('MULTIPLE_FACES_DETECTED'));

    console.log('✓ Passed Test 1: Graduated enforcement transitions correctly (NORMAL -> FIRST_WARNING -> FINAL_WARNING -> FLAGGED_FOR_REVIEW).');
  }

  // -------------------------------------------------------------
  // Test 2: Event Deduplication & Unsupported Frame Filtering
  // -------------------------------------------------------------
  console.log('\n[Test 2] Deduplication of overlapping events & frame filtering');
  {
    const now = Date.now();
    const rawEvents: IntegrityEvent[] = [
      { id: 'e-1', timestamp: now, category: 'TAB_HIDDEN', severity: 'MEDIUM', description: 'Tab switch 1', reviewed: false },
      // Duplicate TAB_HIDDEN within 1000ms window -> should be deduplicated
      { id: 'e-2', timestamp: now + 500, category: 'TAB_HIDDEN', severity: 'MEDIUM', description: 'Tab switch 1 duplicate', reviewed: false },
      // Overlapping WINDOW_BLUR within 2000ms window -> should be deduplicated
      { id: 'e-3', timestamp: now + 600, category: 'WINDOW_BLUR', severity: 'LOW', description: 'Blur duplicate of tab hidden', reviewed: false },
      // Unsupported frame / camera initialization artifact -> should be ignored as invalid incident
      { id: 'e-4', timestamp: now + 3000, category: 'FACE_NOT_DETECTED', severity: 'LOW', description: 'UNSUPPORTED: detector unready', evidence: 'UNSUPPORTED: video dimensions not ready', reviewed: false },
      // Valid FACE_NOT_DETECTED after window
      { id: 'e-5', timestamp: now + 5000, category: 'FACE_NOT_DETECTED', severity: 'HIGH', description: 'Real face absence', reviewed: false },
    ];

    const deduplicated = integrityPolicyService.deduplicateIncidents(rawEvents);
    assert.strictEqual(deduplicated.length, 2, 'Expected exactly 2 valid distinct incidents after deduplication');
    assert.strictEqual(deduplicated[0].id, 'e-1');
    assert.strictEqual(deduplicated[1].id, 'e-5');

    console.log('✓ Passed Test 2: Overlapping blur/visibility and unready camera frames filtered.');
  }

  // -------------------------------------------------------------
  // Test 3: Server-side Persistence & Refresh/Resume Protection
  // -------------------------------------------------------------
  console.log('\n[Test 3] Server persistence & preventing resume of terminated sessions');
  {
    const testSessionId = `test-resume-${Date.now()}`;
    const studentId = `student-persist-${Date.now()}`;

    const newSession: VivaSession = {
      id: testSessionId,
      studentId,
      startTime: Date.now(),
      currentPhase: 'FUNDAMENTALS',
      transcript: [],
      turns: [],
      integrityEvents: [],
      status: 'ACTIVE',
    };

    // 1. Save new session to database
    await serverVivaStorage.saveSession(newSession);

    // 2. Query active session -> should be returned
    const active1 = await serverVivaStorage.getActiveSession(studentId);
    assert(active1 !== null, 'Active session must be found');
    assert.strictEqual(active1.id, testSessionId);

    // 3. Terminate session via authoritative server API
    const termRes = await serverVivaStorage.terminateSession(
      testSessionId,
      'Camera unavailable for 20 continuous seconds',
      'camera'
    );
    assert.strictEqual(termRes.success, true);
    assert.strictEqual(termRes.data?.status, 'TERMINATED');
    assert.strictEqual(termRes.data?.enforcementStage, 'TERMINATED');
    assert.strictEqual(termRes.data?.terminatedDevice, 'camera');

    // 4. Query active session after refresh/resume attempt -> MUST be null (cannot resume terminated viva)
    const activeAfterTerm = await serverVivaStorage.getActiveSession(studentId);
    assert.strictEqual(activeAfterTerm, null, 'Terminated session must NEVER be resumed');

    // 5. Query getSession directly -> session data is preserved
    const storedTerm = await serverVivaStorage.getSession(testSessionId);
    assert(storedTerm !== null);
    assert.strictEqual(storedTerm.status, 'TERMINATED');
    assert.strictEqual(storedTerm.terminationReason, 'Camera unavailable for 20 continuous seconds');

    console.log('✓ Passed Test 3: Terminated session persisted and cannot be bypassed via resume/refresh.');
  }

  // -------------------------------------------------------------
  // Test 4: Camera & Microphone 20s Recovery Deadline & Cancellation
  // -------------------------------------------------------------
  console.log('\n[Test 4] Device recovery countdown & cancellation on restoration');
  {
    const sessId = `test-device-${Date.now()}`;
    const studentId = `student-device-${Date.now()}`;

    const sess: VivaSession = {
      id: sessId,
      studentId,
      startTime: Date.now(),
      currentPhase: 'DEPTH',
      transcript: [],
      turns: [],
      integrityEvents: [],
      status: 'ACTIVE',
    };
    await serverVivaStorage.saveSession(sess);

    // 1. Camera becomes unavailable (hardware disconnected)
    const camDownEvt: DeviceAvailabilityEvent = {
      id: `dev-1-${Date.now()}`,
      timestamp: Date.now(),
      device: 'camera',
      status: 'UNAVAILABLE',
      state: 'UNAVAILABLE',
      reason: 'HARDWARE_DISCONNECTED',
      details: 'Camera unplugged',
    };
    await serverVivaStorage.saveDeviceEvent(sessId, camDownEvt);

    const s1 = await serverVivaStorage.getSession(sessId);
    assert(s1?.recoveryDeadline !== undefined, 'Recovery deadline must be set on device failure');
    assert.strictEqual(s1?.terminatedDevice, 'camera');
    const deadline1 = s1?.recoveryDeadline!;
    assert(deadline1 > Date.now(), 'Deadline must be in the future');

    // 2. Camera recovered within 5 seconds -> should cancel recovery deadline
    const camUpEvt: DeviceAvailabilityEvent = {
      id: `dev-2-${Date.now()}`,
      timestamp: Date.now() + 1000,
      device: 'camera',
      status: 'RESTORED',
      state: 'RESTORED',
      reason: 'RECOVERED',
    };
    await serverVivaStorage.saveDeviceEvent(sessId, camUpEvt);

    const s2 = await serverVivaStorage.getSession(sessId);
    assert(!s2?.recoveryDeadline, 'Recovery deadline must be cancelled on recovery');
    assert(!s2?.terminatedDevice, 'Terminated device must be cleared on recovery');

    // 3. Microphone fails (track disabled)
    const micDownEvt: DeviceAvailabilityEvent = {
      id: `dev-3-${Date.now()}`,
      timestamp: Date.now() + 2000,
      device: 'microphone',
      status: 'UNAVAILABLE',
      state: 'UNAVAILABLE',
      reason: 'TRACK_DISABLED',
    };
    await serverVivaStorage.saveDeviceEvent(sessId, micDownEvt);

    const s3 = await serverVivaStorage.getSession(sessId);
    assert(s3?.recoveryDeadline !== undefined);
    assert.strictEqual(s3?.terminatedDevice, 'microphone');

    console.log('✓ Passed Test 4: 20s countdown initiated on disconnection and cancelled on genuine restoration.');
  }

  // -------------------------------------------------------------
  // Test 5: Session Termination Preserving Answers, Transcripts, Scores
  // -------------------------------------------------------------
  console.log('\n[Test 5] Session termination preserving completed answers and rubric scores');
  {
    const sessId = `test-preserve-${Date.now()}`;
    const studentId = `student-preserve-${Date.now()}`;

    // Create session with 2 completed turns
    const q1 = questionBank[0];
    const q2 = questionBank[1];

    const turn1: VivaTurn = {
      id: `turn-preserve-${Date.now()}`,
      question: q1,
      answer: {
        text: 'A process is an execution environment with private memory space, while threads share the process memory.',
        transcriptSegments: ['A process is an execution environment...'],
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Clear distinction between memory space sharing and isolation.',
          matchedConcepts: ['Address space', 'Isolation'],
          missingConcepts: [],
          relevance: 'ON_TOPIC',
          topic: q1.topic,
        },
      },
      timestamp: Date.now() - 30000,
    };

    const sessWithTurns: VivaSession = {
      id: sessId,
      studentId,
      startTime: Date.now() - 60000,
      currentPhase: 'FUNDAMENTALS',
      transcript: [
        { id: `t-1-${Date.now()}`, speaker: 'AI', text: q1.text, timestamp: Date.now() - 50000 },
        { id: `t-2-${Date.now()}`, speaker: 'STUDENT', text: turn1.answer!.text, timestamp: Date.now() - 40000 },
      ],
      turns: [turn1],
      integrityEvents: [],
      status: 'ACTIVE',
    };

    await serverVivaStorage.saveSession(sessWithTurns);

    // Authoritative termination due to expired camera deadline
    const termRes = await serverVivaStorage.terminateSession(
      sessId,
      'Camera remained unavailable for continuous 20 seconds',
      'camera'
    );

    assert(termRes.success);
    const terminated = termRes.data!;

    // 1. Session marked as TERMINATED
    assert.strictEqual(terminated.status, 'TERMINATED');
    assert.strictEqual(terminated.enforcementStage, 'TERMINATED');
    assert.strictEqual(terminated.terminatedDevice, 'camera');

    // 2. Answers and transcripts preserved
    assert.strictEqual(terminated.turns.length, 1);
    assert.strictEqual(terminated.turns[0].answer?.text, turn1.answer!.text);
    assert.strictEqual(terminated.transcript.length, 2);

    // 3. Technical score calculated only from actual completed rubric assessments
    assert(terminated.score !== undefined);
    assert(terminated.score.totalScore > 0);
    assert.strictEqual(terminated.score.conceptualUnderstanding.score, 5);

    console.log('✓ Passed Test 5: Termination preserves completed answers, transcript dialogue, and rubric assessment.');
  }

  // -------------------------------------------------------------
  // Test 6: Decoupling Academic Marks from Telemetry & Faculty Decisions
  // -------------------------------------------------------------
  console.log('\n[Test 6] Scoring strictly decoupled from telemetry; faculty decision workflow');
  {
    const sessId = `test-scoring-${Date.now()}`;
    const studentId = `student-scoring-${Date.now()}`;

    const q1 = questionBank[0];
    const turn1: VivaTurn = {
      id: 'turn-score-1',
      question: q1,
      answer: {
        text: 'Threads provide lightweight concurrency within the same address space.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Strong explanation.',
          matchedConcepts: ['Concurrency', 'Address space'],
          missingConcepts: [],
          relevance: 'ON_TOPIC',
          topic: q1.topic,
        },
      },
      timestamp: Date.now() - 20000,
    };

    const q2 = questionBank[1];
    const turn2: VivaTurn = {
      id: 'turn-score-2',
      question: q2,
      answer: {
        text: 'Deadlock requires mutual exclusion, hold and wait, no preemption, and circular wait.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'All 4 conditions identified.',
          matchedConcepts: ['mutual exclusion', 'hold and wait', 'no preemption', 'circular wait'],
          missingConcepts: [],
          relevance: 'ON_TOPIC',
          topic: q2.topic,
        },
      },
      timestamp: Date.now() - 15000,
    };

    const q3 = questionBank[2];
    const turn3: VivaTurn = {
      id: 'turn-score-3',
      question: q3,
      answer: {
        text: 'Virtual memory uses paging to map logical address space to disk backing storage overcoming physical memory limits.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Excellent depth on virtual memory.',
          matchedConcepts: ['uses disk as extension of ram', 'page faults', 'solves physical memory limits'],
          missingConcepts: [],
          relevance: 'ON_TOPIC',
          topic: q3.topic,
        },
      },
      timestamp: Date.now() - 10000,
    };

    // Session has 3 integrity incidents
    const sess: VivaSession = {
      id: sessId,
      studentId,
      startTime: Date.now() - 30000,
      currentPhase: 'COMPLETE',
      transcript: [],
      turns: [turn1, turn2, turn3],
      integrityEvents: [
        { id: 'i-1', timestamp: Date.now() - 25000, category: 'TAB_HIDDEN', severity: 'MEDIUM', description: 'Tab switch', reviewed: false },
        { id: 'i-2', timestamp: Date.now() - 20000, category: 'FACE_NOT_DETECTED', severity: 'HIGH', description: 'Face away', reviewed: false },
        { id: 'i-3', timestamp: Date.now() - 15000, category: 'MULTIPLE_FACES_DETECTED', severity: 'HIGH', description: 'Two faces', reviewed: false },
      ],
      status: 'COMPLETED',
    };

    // Calculate score using standard scoringService
    const calculatedScore = scoringService.calculateFinalScore(sess);
    sess.score = calculatedScore;
    await serverVivaStorage.saveSession(sess);

    // VERIFY: Integrity incidents did NOT silently deduct the academic rubric score
    assert.strictEqual(sess.score.conceptualUnderstanding.score, 5);
    const originalTotal = sess.score.totalScore;
    assert(originalTotal >= 70, 'Rubric score must remain authentic and unaffected by raw telemetry');

    // Faculty Review Action: Apply an authorized 10% institutional penalty with documented justification
    const facultyDecision: SessionFacultyDecision = {
      decision: 'CONFIRMED_VIOLATION',
      type: 'CONFIRMED_VIOLATION',
      evaluatorId: 'Prof. Turing / CS Faculty',
      reason: 'Reviewed video logs; second person assisted with answers at turn 1.',
      justification: 'Reviewed video logs; second person assisted with answers at turn 1.',
      timestamp: Date.now(),
      penaltyPercentage: 10,
    };

    const decRes = await serverVivaStorage.saveSessionFacultyDecision(sessId, facultyDecision);
    assert(decRes.success);
    const updatedSess = decRes.data!;

    // VERIFY: originalScore is preserved for audit trail
    assert(updatedSess.originalScore !== undefined, 'Original score must be preserved');
    assert.strictEqual(updatedSess.originalScore.totalScore, originalTotal);

    // VERIFY: updated score has explicit 10% deduction
    const expectedDeducted = Math.round(originalTotal * 0.9);
    assert.strictEqual(updatedSess.score?.totalScore, expectedDeducted);

    // VERIFY: conceptual rubric marks inside are still intact
    assert.strictEqual(updatedSess.score?.conceptualUnderstanding.score, 5);

    // Test False Positive Dismissal:
    const dismissalDecision: SessionFacultyDecision = {
      decision: 'DISMISSED_FALSE_POSITIVE',
      type: 'DISMISSED_FALSE_POSITIVE',
      evaluatorId: 'Prof. Turing / CS Faculty',
      reason: 'Reviewed telemetry: camera lighting glitch falsely detected no face. Reinstating full score.',
      justification: 'Reviewed telemetry: camera lighting glitch falsely detected no face. Reinstating full score.',
      timestamp: Date.now(),
      penaltyPercentage: 0,
    };
    const dismissRes = await serverVivaStorage.saveSessionFacultyDecision(sessId, dismissalDecision);
    assert(dismissRes.success);
    assert.strictEqual(dismissRes.data?.score?.totalScore, originalTotal, 'Score restored to original after false positive dismissal');

    console.log('✓ Passed Test 6: Scoring decoupled from telemetry; faculty review preserves audit history & original score.');
  }

  // -------------------------------------------------------------
  // Test 7: Simultaneous Camera & Microphone Failures
  // -------------------------------------------------------------
  console.log('\n[Test 7] Simultaneous camera and microphone disconnections');
  {
    const sessId = `test-simul-${Date.now()}`;
    const studentId = `student-simul-${Date.now()}`;

    const sess: VivaSession = {
      id: sessId,
      studentId,
      startTime: Date.now(),
      currentPhase: 'DEPTH',
      transcript: [],
      turns: [],
      integrityEvents: [],
      status: 'ACTIVE',
    };
    await serverVivaStorage.saveSession(sess);

    // Camera fails
    await serverVivaStorage.saveDeviceEvent(sessId, {
      id: `dev-c-${Date.now()}`,
      timestamp: Date.now(),
      device: 'camera',
      state: 'UNAVAILABLE',
      status: 'UNAVAILABLE',
      reason: 'HARDWARE_DISCONNECTED',
    });

    // Mic also fails 2 seconds later
    await serverVivaStorage.saveDeviceEvent(sessId, {
      id: `dev-m-${Date.now()}`,
      timestamp: Date.now() + 2000,
      device: 'microphone',
      state: 'UNAVAILABLE',
      status: 'UNAVAILABLE',
      reason: 'TRACK_MUTED',
    });

    const s = await serverVivaStorage.getSession(sessId);
    assert(s?.recoveryDeadline !== undefined && s?.recoveryDeadline !== null);
    assert.strictEqual(s?.deviceHistory?.length, 2);

    // Camera restores, but microphone remains unavailable
    await serverVivaStorage.saveDeviceEvent(sessId, {
      id: `dev-c-res-${Date.now()}`,
      timestamp: Date.now() + 3000,
      device: 'camera',
      state: 'RESTORED',
      status: 'RESTORED',
      reason: 'RECOVERED',
    });

    // Microphone restores
    await serverVivaStorage.saveDeviceEvent(sessId, {
      id: `dev-m-res-${Date.now()}`,
      timestamp: Date.now() + 4000,
      device: 'microphone',
      state: 'RESTORED',
      status: 'RESTORED',
      reason: 'RECOVERED',
    });

    const sAllRestored = await serverVivaStorage.getSession(sessId);
    assert(!sAllRestored?.recoveryDeadline, 'Deadline must be cancelled once devices are restored');
    assert(sAllRestored?.status === 'IN_PROGRESS' || sAllRestored?.status === 'ACTIVE');

    console.log('✓ Passed Test 7: Simultaneous camera and microphone track failures tracked and safely recovered.');
  }

  // -------------------------------------------------------------
  // Test 8: Authoritative 20-Second Recovery Window Expiration
  // -------------------------------------------------------------
  console.log('\n[Test 8] Authoritative 20s recovery deadline expiry triggering termination');
  {
    const sessId = `test-expiry-${Date.now()}`;
    const studentId = `student-expiry-${Date.now()}`;

    const sess: VivaSession = {
      id: sessId,
      studentId,
      startTime: Date.now() - 30000,
      currentPhase: 'DEPTH',
      transcript: [],
      turns: [],
      integrityEvents: [],
      status: 'ACTIVE',
      recoveryDeadline: Date.now() - 1000, // already expired in past
      terminatedDevice: 'camera',
    };
    await serverVivaStorage.saveSession(sess);

    // Query active session: getActiveSession detects expired recovery deadline and terminates authoritatively
    const active = await serverVivaStorage.getActiveSession(studentId);
    assert.strictEqual(active, null, 'Session with expired deadline must not be active');

    const s = await serverVivaStorage.getSession(sessId);
    assert.strictEqual(s?.status, 'TERMINATED');
    assert.strictEqual(s?.enforcementStage, 'TERMINATED');
    assert(s?.terminationReason?.includes('20 continuous seconds'));

    console.log('✓ Passed Test 8: Authoritative recovery deadline expiration terminates viva on server.');
  }

  // -------------------------------------------------------------
  // Test 9: Idempotent API Writes & Retried Termination
  // -------------------------------------------------------------
  console.log('\n[Test 9] Idempotent API requests and retried termination');
  {
    const sessId = `test-idemp-${Date.now()}`;
    const sess: VivaSession = {
      id: sessId,
      studentId: `student-idemp-${Date.now()}`,
      startTime: Date.now(),
      currentPhase: 'FUNDAMENTALS',
      transcript: [],
      turns: [],
      integrityEvents: [],
      status: 'ACTIVE',
    };
    await serverVivaStorage.saveSession(sess);

    // 1st termination request
    const r1 = await serverVivaStorage.terminateSession(sessId, 'Camera failure', 'camera');
    assert.strictEqual(r1.success, true);
    assert.strictEqual(r1.data?.status, 'TERMINATED');

    // 2nd duplicated termination request
    const r2 = await serverVivaStorage.terminateSession(sessId, 'Camera failure retry', 'camera');
    assert.strictEqual(r2.success, true);
    assert.strictEqual(r2.data?.status, 'TERMINATED');
    assert.strictEqual(r2.data?.terminationReason, 'Camera failure'); // Original reason preserved

    console.log('✓ Passed Test 9: Idempotent termination requests handled safely without race condition.');
  }

  // -------------------------------------------------------------
  // Test 10: Existing Scoring & Adaptive Question Regression
  // -------------------------------------------------------------
  console.log('\n[Test 10] Deterministic rubric scoring and question bank integrity');
  {
    assert(questionBank.length >= 10, 'Question bank must be loaded');
    const firstQ = questionBank[0];
    assert.strictEqual(firstQ.topic, 'Operating Systems');

    const mockSession: VivaSession = {
      id: 'mock-reg-sess',
      studentId: 'reg-student',
      startTime: Date.now() - 900000,
      endTime: Date.now(),
      currentPhase: 'COMPLETE',
      transcript: [],
      turns: [
        {
          id: 'turn-r1',
          question: questionBank[0],
          answer: {
            text: 'A process is an isolated address space, threads share address space and resources.',
            evaluation: {
              level: 'STRONG',
              score: 5,
              reason: 'Excellent understanding.',
              matchedConcepts: ['Address space', 'Isolation'],
              missingConcepts: [],
              relevance: 'ON_TOPIC',
              topic: questionBank[0].topic,
            },
          },
          timestamp: Date.now() - 800000,
        },
      ],
      integrityEvents: [],
    };

    const finalScore = scoringService.calculateFinalScore(mockSession);
    assert(finalScore.totalScore > 0);
    assert.strictEqual(finalScore.conceptualUnderstanding.score, 5);
    assert(finalScore.conceptualUnderstanding.evidence.length > 0);

    console.log('✓ Passed Test 10: Deterministic scoring and rubric evidence remain fully intact.');
  }

  console.log('\n======================================================');
  console.log('ALL STRICT ACADEMIC INTEGRITY ENFORCEMENT TESTS PASSED!');
  console.log('======================================================\n');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('\n❌ TEST FAILURE:', err);
  process.exit(1);
});
