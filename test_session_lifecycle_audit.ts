import assert from 'node:assert';
import { ServerDatabase } from './lib/server/db';
import { scoringService } from './lib/services/scoringService';
import { integrityPolicyService } from './lib/services/integrityPolicyService';
import { questionBank } from './lib/data/questionBank';
import {
  VivaSession,
  VivaTurn,
  SessionFacultyDecision,
  IntegrityEvent,
} from './lib/types';

async function runSessionLifecycleAuditTests() {
  console.log('==================================================================');
  console.log('RUNNING COMPREHENSIVE SESSION LIFECYCLE & AUDIT REGRESSION TESTS');
  console.log('==================================================================\n');

  const db = new ServerDatabase(':memory:');

  // =====================================================================
  // TEST 1: Normal completion with a valid final score
  // =====================================================================
  console.log('--- TEST 1: Normal completion with a valid final score ---');
  {
    const start = Date.now() - 600000;
    const end = Date.now() - 60000;
    const sessId = `sess-norm-comp-${Date.now()}`;

    // Turns assessing conceptual, depth, problem-solving, practical knowledge, and communication
    const t1: VivaTurn = {
      id: 't-norm-1',
      question: questionBank[0], // os-1, easy
      answer: {
        text: 'A process has its own isolated address space, while threads share memory within the same process.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Clear conceptual understanding.',
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 60000,
    };

    const t2: VivaTurn = {
      id: 't-norm-2',
      question: questionBank[1], // os-2, medium (problem-solving)
      answer: {
        text: 'The four necessary conditions for deadlock are mutual exclusion, hold and wait, no preemption, and circular wait.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'All four deadlock conditions correctly identified.',
          matchedConcepts: ['mutual exclusion', 'hold and wait', 'no preemption', 'circular wait'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 180000,
    };

    const t3: VivaTurn = {
      id: 't-norm-3',
      question: questionBank[2], // os-3, hard (depth & practical)
      answer: {
        text: 'Virtual memory extends physical RAM using secondary disk storage and paging. When an unmapped page is accessed, page faults trigger demand paging to solve physical RAM limits.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Comprehensive explanation of virtual memory, paging, and physical memory limitations.',
          matchedConcepts: ['uses disk as extension of ram', 'page faults', 'solves physical memory limits'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 300000,
    };

    const normalSession: VivaSession = {
      id: sessId,
      studentId: 'student-normal',
      startTime: start,
      endTime: end,
      currentPhase: 'COMPLETE',
      status: 'COMPLETED',
      turns: [t1, t2, t3],
      transcript: [
        { id: 'tr-1', speaker: 'AI', text: questionBank[0].text, timestamp: start },
        { id: 'tr-2', speaker: 'STUDENT', text: t1.answer!.text, timestamp: start + 60000 },
      ],
      integrityEvents: [],
    };

    const saveRes = db.saveSession(normalSession);
    assert.strictEqual(saveRes.success, true, 'Saving normal completed session must succeed');

    const loaded = db.getSession(sessId);
    assert.ok(loaded, 'Loaded session must exist');
    assert.strictEqual(loaded.status, 'COMPLETED', 'Status must be COMPLETED');
    assert.strictEqual(loaded.currentPhase, 'COMPLETE', 'Phase must be COMPLETE');
    assert.ok(loaded.endTime, 'Finish timestamp must exist');
    assert.strictEqual(loaded.endTime, end, 'Finish timestamp must match end time');
    assert.ok(loaded.endTime > loaded.startTime, 'Finish timestamp must be after start time');

    // Rubric evaluations
    assert.ok(loaded.score, 'Final score must be calculated');
    assert.strictEqual(loaded.score.conceptualUnderstanding.score, 5);
    assert.strictEqual(loaded.score.depthAndReasoning.score, 5);
    assert.strictEqual(loaded.score.problemSolving.score, 5);
    assert.strictEqual(loaded.score.practicalKnowledge.score, 5);
    assert.strictEqual(loaded.score.communication.score, 5);
    assert.strictEqual(loaded.score.totalScore, 100, 'All 5 assessed rubrics at 5/5 yield genuine 100/100');

    console.log('✓ PASS: Normal completion with valid final score verified (100/100 fully supported).\n');
  }

  // =====================================================================
  // TEST 2: Completion with incomplete rubric assessments
  // =====================================================================
  console.log('--- TEST 2: Completion with incomplete rubric assessments ---');
  {
    const start = Date.now() - 300000;
    const sessId = `sess-incomp-rubric-${Date.now()}`;

    // Only 1 easy turn completed (only conceptual and communication assessed)
    const t1: VivaTurn = {
      id: 't-incomp-1',
      question: questionBank[0], // os-1, easy
      answer: {
        text: 'A process is an isolated address space, threads share address space and resources.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Solid explanation of process vs thread.',
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 60000,
    };

    const prematureCompleted: VivaSession = {
      id: sessId,
      studentId: 'student-incomplete-rubric',
      startTime: start,
      status: 'COMPLETED',
      currentPhase: 'COMPLETE',
      turns: [t1],
      transcript: [],
      integrityEvents: [],
    };

    db.saveSession(prematureCompleted);
    const loaded = db.getSession(sessId);
    assert.ok(loaded, 'Session must exist');
    assert.strictEqual(loaded.status, 'COMPLETED');
    assert.ok(loaded.endTime, 'Must populate consistent finish timestamp for completed session');

    // Score must reflect ONLY assessed rubrics
    assert.ok(loaded.score, 'Score must exist');
    assert.strictEqual(loaded.score.conceptualUnderstanding.score, 5, 'Conceptual score is 5');
    assert.strictEqual(loaded.score.communication.score, 5, 'Communication score is 5');
    assert.strictEqual(loaded.score.depthAndReasoning.score, 0, 'Unassessed depth must be 0');
    assert.strictEqual(loaded.score.problemSolving.score, 0, 'Unassessed problem solving must be 0');
    assert.strictEqual(loaded.score.practicalKnowledge.score, 0, 'Unassessed practical knowledge must be 0');

    // (5/5)*30 + 0 + 0 + 0 + (5/5)*10 = 40
    assert.strictEqual(loaded.score.totalScore, 40, '1-turn session MUST NOT award 100/100; must score 40/100');
    assert.notStrictEqual(loaded.score.totalScore, 100, 'Must NOT award 100/100 for 1 turn');

    // Evidence must clearly explain unassessed criteria
    assert.match(loaded.score.depthAndReasoning.evidence[0].reason, /not assessed/i);
    assert.match(loaded.score.problemSolving.evidence[0].reason, /not assessed/i);
    assert.match(loaded.score.practicalKnowledge.evidence[0].reason, /not assessed/i);

    console.log('✓ PASS: Incomplete rubric session correctly awarded partial score (40/100) instead of fabricated 100/100.\n');
  }

  // =====================================================================
  // TEST 3: Termination before any answer is assessed
  // =====================================================================
  console.log('--- TEST 3: Termination before any answer is assessed ---');
  {
    const sessId = `sess-term-zero-turns-${Date.now()}`;
    const start = Date.now() - 60000;

    const zeroTurnSession: VivaSession = {
      id: sessId,
      studentId: 'student-zero-turns',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      turns: [], // Zero turns!
      transcript: [],
      integrityEvents: [],
    };

    db.saveSession(zeroTurnSession);

    // Terminate due to camera disconnection during warmup
    const termRes = db.terminateSession(sessId, 'Camera disconnected before assessment began', 'camera');
    assert.strictEqual(termRes.success, true);

    const loaded = db.getSession(sessId);
    assert.ok(loaded);
    assert.strictEqual(loaded.status, 'TERMINATED', 'Status must be TERMINATED');
    assert.strictEqual(loaded.terminationReason, 'Camera disconnected before assessment began');
    assert.strictEqual(loaded.terminatedDevice, 'camera');
    assert.ok(loaded.endTime, 'Finish timestamp must be set');

    // CRITICAL: Score must NOT be fabricated! Must NOT show 2/100!
    assert.strictEqual(loaded.score, undefined, 'Score must be undefined for session with 0 assessed answers');
    const calcScore = scoringService.calculateFinalScore(loaded);
    assert.strictEqual(calcScore, undefined, 'calculateFinalScore must return undefined when no turns are assessed');

    console.log('✓ PASS: Terminated session with 0 turns has score undefined (never 2/100).\n');
  }

  // =====================================================================
  // TEST 4: Termination after one or more assessed answers
  // =====================================================================
  console.log('--- TEST 4: Termination after one or more assessed answers ---');
  {
    const sessId = `sess-term-with-turns-${Date.now()}`;
    const start = Date.now() - 120000;

    const t1: VivaTurn = {
      id: 't-term-1',
      question: questionBank[0], // os-1
      answer: {
        text: 'Processes have separate address space, threads share memory.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Solid definition.',
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 30000,
    };

    const sessionWithTurn: VivaSession = {
      id: sessId,
      studentId: 'student-term-with-turn',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'FUNDAMENTALS',
      turns: [t1],
      transcript: [
        { id: 'tr-term-1', speaker: 'AI', text: 'Explain process vs thread', timestamp: start },
        { id: 'tr-term-2', speaker: 'STUDENT', text: t1.answer!.text, timestamp: start + 30000 },
      ],
      integrityEvents: [],
    };

    db.saveSession(sessionWithTurn);

    // Terminate due to continuous 20s recovery failure
    const termRes = db.terminateSession(
      sessId,
      'Continuous 20-second recovery window elapsed without microphone restoration.',
      'microphone'
    );
    assert.strictEqual(termRes.success, true);

    const loaded = db.getSession(sessId);
    assert.ok(loaded);
    assert.strictEqual(loaded.status, 'TERMINATED');
    assert.strictEqual(loaded.terminationReason, 'Continuous 20-second recovery window elapsed without microphone restoration.');
    assert.strictEqual(loaded.terminatedDevice, 'microphone');
    assert.strictEqual(loaded.turns.length, 1, 'Submitted turns must be preserved');
    assert.strictEqual(loaded.transcript.length, 2, 'Dialogue transcript must be preserved');

    // Score must legitimately reflect the assessed turn
    assert.ok(loaded.score, 'Score must be preserved from legitimate completed rubric assessments');
    assert.strictEqual(loaded.score.conceptualUnderstanding.score, 5);
    assert.strictEqual(loaded.score.totalScore, 40, 'Valid partial score preserved (40/100)');

    console.log('✓ PASS: Terminated session preserves turns, transcripts, and valid partial score (40/100).\n');
  }

  // =====================================================================
  // TEST 5: Timeout versus device-disconnection races
  // =====================================================================
  console.log('--- TEST 5: Timeout versus device-disconnection races ---');
  {
    const sessId = `sess-race-${Date.now()}`;
    const start = Date.now() - 15 * 60 * 1000 - 5000; // Already expired (15m + 5s)

    const expiredSession: VivaSession = {
      id: sessId,
      studentId: 'student-race',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'DEPTH',
      turns: [],
      transcript: [],
      integrityEvents: [],
    };

    db.saveSession(expiredSession);

    // Trigger getActiveSession which auto-finalizes expired session
    const active = db.getActiveSession('student-race');
    assert.strictEqual(active, null, 'Expired session must not be returned as active');

    const finalized = db.getSession(sessId);
    assert.ok(finalized);
    assert.strictEqual(finalized.status, 'COMPLETED', 'Session must be finalized as COMPLETED on timeout');

    // Now a late device failure arrives after session was already completed
    const lateDevRes = db.saveDeviceEvent(sessId, {
      id: `late-dev-${Date.now()}`,
      timestamp: Date.now(),
      device: 'camera',
      state: 'UNAVAILABLE',
      status: 'UNAVAILABLE',
      reason: 'HARDWARE_DISCONNECTED',
    });
    assert.strictEqual(lateDevRes.success, true);

    const afterLateEvent = db.getSession(sessId);
    assert.strictEqual(afterLateEvent?.status, 'COMPLETED', 'Completed session must NOT be mutated by late device event');
    assert.strictEqual(afterLateEvent?.recoveryDeadline, null, 'Completed session must not set recovery deadline');

    // Late terminate call must also be ignored on completed session
    const lateTermRes = db.terminateSession(sessId, 'Late camera failure', 'camera');
    assert.strictEqual(lateTermRes.success, true);
    const finalSession = db.getSession(sessId);
    assert.strictEqual(finalSession?.status, 'COMPLETED', 'Completed session must NOT be overridden by late terminate call');

    console.log('✓ PASS: Timeout vs device-disconnection race handled cleanly without status corruption.\n');
  }

  // =====================================================================
  // TEST 6: Score consistency after refresh and faculty review
  // =====================================================================
  console.log('--- TEST 6: Score consistency after refresh and faculty review ---');
  {
    const sessId = `sess-score-consistency-${Date.now()}`;
    const start = Date.now() - 500000;
    const end = Date.now() - 100000;

    const t1: VivaTurn = {
      id: 't-consist-1',
      question: questionBank[0], // os-1
      answer: {
        text: 'A process is an isolated address space, threads share memory.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Correct explanation.',
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 60000,
    };

    const session: VivaSession = {
      id: sessId,
      studentId: 'student-consistency',
      startTime: start,
      endTime: end,
      currentPhase: 'COMPLETE',
      status: 'COMPLETED',
      turns: [t1],
      transcript: [],
      integrityEvents: [],
    };

    db.saveSession(session);

    // Initial load (simulating page refresh)
    const load1 = db.getSession(sessId);
    assert.ok(load1?.score);
    const originalScore = load1.score;

    // Second load (simulating second refresh)
    const load2 = db.getSession(sessId);
    assert.deepStrictEqual(load2?.score, originalScore, 'Score must be 100% consistent across refreshes');

    // Faculty review with no penalty
    const decision: SessionFacultyDecision = {
      decision: 'NO_PENALTY',
      type: 'NO_PENALTY',
      evaluatorId: 'Dr. Hopper',
      reason: 'Standard review completed.',
      justification: 'All answers verified.',
      timestamp: Date.now(),
    };

    const reviewRes = db.saveSessionFacultyDecision(sessId, decision);
    assert.strictEqual(reviewRes.success, true);

    const afterReview = db.getSession(sessId);
    assert.deepStrictEqual(afterReview?.score, originalScore, 'Faculty review without penalty must preserve original score');

    console.log('✓ PASS: Score remains 100% consistent across reloads and faculty reviews.\n');
  }

  // =====================================================================
  // TEST 7: Integrity review decisions preserving original academic scores
  // =====================================================================
  console.log('--- TEST 7: Integrity review decisions preserving original academic scores ---');
  {
    const sessId = `sess-integ-preserve-${Date.now()}`;
    const start = Date.now() - 400000;
    const end = Date.now() - 50000;

    const t1: VivaTurn = {
      id: 't-integ-1',
      question: questionBank[0],
      answer: {
        text: 'Process has separate memory, threads share memory.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Good concepts.',
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 60000,
    };

    // 3 distinct integrity categories
    const events: IntegrityEvent[] = [
      { id: 'ev-1', timestamp: start + 70000, category: 'TAB_HIDDEN', severity: 'MEDIUM', description: 'Tab hidden', reviewed: false },
      { id: 'ev-2', timestamp: start + 120000, category: 'WINDOW_BLUR', severity: 'LOW', description: 'Window blurred', reviewed: false },
      { id: 'ev-3', timestamp: start + 180000, category: 'MULTIPLE_SPEAKERS', severity: 'HIGH', description: 'Secondary voice heard', reviewed: false },
    ];

    const session: VivaSession = {
      id: sessId,
      studentId: 'student-integrity-review',
      startTime: start,
      endTime: end,
      currentPhase: 'COMPLETE',
      status: 'COMPLETED',
      turns: [t1],
      transcript: [],
      integrityEvents: events,
    };

    db.saveSession(session);
    const loaded = db.getSession(sessId);
    assert.ok(loaded?.score);

    // Verify 3 distinct categories are counted and agree
    const policy = integrityPolicyService.evaluatePolicy(loaded);
    assert.strictEqual(policy.incidentCount, 3, 'Incident count must reflect all 3 distinct categories');
    assert.strictEqual(policy.categoriesInvolved.length, 3, 'Must report 3 categories involved');
    assert.ok(policy.categoriesInvolved.includes('TAB_HIDDEN'));
    assert.ok(policy.categoriesInvolved.includes('WINDOW_BLUR'));
    assert.ok(policy.categoriesInvolved.includes('MULTIPLE_SPEAKERS'));
    assert.strictEqual(policy.stage, 'FLAGGED_FOR_REVIEW', 'Stage must be FLAGGED_FOR_REVIEW');
    assert.strictEqual(policy.mandatoryReview, true, 'Mandatory review required before faculty decision');

    const originalAcademicTotal = loaded.score.totalScore;

    // Faculty reviews and authorizes a 15% institutional penalty
    const penaltyDecision: SessionFacultyDecision = {
      decision: 'CONFIRMED_VIOLATION',
      type: 'CONFIRMED_VIOLATION',
      evaluatorId: 'Prof. Knuth',
      reason: 'Confirmed secondary speaker helped on question 1.',
      justification: 'Audio log confirmed external assistant speaking during turn 1.',
      penaltyPercentage: 15,
      timestamp: Date.now(),
    };

    const decRes = db.saveSessionFacultyDecision(sessId, penaltyDecision);
    assert.strictEqual(decRes.success, true);

    const penalizedSession = db.getSession(sessId);
    assert.ok(penalizedSession);
    assert.ok(penalizedSession.originalScore, 'originalScore must be explicitly preserved');
    assert.strictEqual(penalizedSession.originalScore.totalScore, originalAcademicTotal, 'originalScore must remain untouched');
    const expectedPenalized = Math.round(originalAcademicTotal * 0.85);
    assert.strictEqual(penalizedSession.score?.totalScore, expectedPenalized, 'Adjusted score reflects 15% penalty');

    // Faculty reconsider appeal -> Dismiss false positive
    const dismissDecision: SessionFacultyDecision = {
      decision: 'DISMISSED_FALSE_POSITIVE',
      type: 'DISMISSED_FALSE_POSITIVE',
      evaluatorId: 'Dean Lovelace',
      reason: 'Audio was background television from adjacent room.',
      justification: 'Student provided camera angle showing alone.',
      timestamp: Date.now(),
    };

    db.saveSessionFacultyDecision(sessId, dismissDecision);
    const dismissedSession = db.getSession(sessId);
    assert.strictEqual(dismissedSession?.score?.totalScore, originalAcademicTotal, 'Dismissing false positive restored original score');
    assert.strictEqual(dismissedSession?.originalScore?.totalScore, originalAcademicTotal, 'originalScore remains intact');

    // Policy check after dismissal
    const postDismissPolicy = integrityPolicyService.evaluatePolicy(dismissedSession!);
    assert.strictEqual(postDismissPolicy.mandatoryReview, false, 'Mandatory review cleared after dismissal');

    console.log('✓ PASS: Faculty decisions preserve original scores, apply documented penalties, and restore on dismissal.\n');
  }

  // =====================================================================
  // TEST 8: Existing persistence and enforcement regressions
  // =====================================================================
  console.log('--- TEST 8: Existing persistence and enforcement regressions ---');
  {
    const sessId = `sess-regress-${Date.now()}`;
    const start = Date.now() - 100000;

    const termSession: VivaSession = {
      id: sessId,
      studentId: 'student-regress',
      startTime: start,
      status: 'TERMINATED',
      currentPhase: 'COMPLETE',
      endTime: start + 50000,
      terminationReason: 'Tab switch limit exceeded',
      enforcementStage: 'TERMINATED',
      mandatoryReview: true,
      turns: [],
      transcript: [],
      integrityEvents: [],
    };

    db.saveSession(termSession);

    // Regression 8.1: Terminated session cannot be resumed
    const active = db.getActiveSession('student-regress');
    assert.strictEqual(active, null, 'Terminated session must NEVER be resumed by getActiveSession');

    // Regression 8.2: Terminated session preserves termination fields
    const loadedTerm = db.getSession(sessId);
    assert.ok(loadedTerm);
    assert.strictEqual(loadedTerm.status, 'TERMINATED');
    assert.strictEqual(loadedTerm.terminationReason, 'Tab switch limit exceeded');
    assert.strictEqual(loadedTerm.enforcementStage, 'TERMINATED');
    assert.strictEqual(loadedTerm.score, undefined, 'Zero-turn terminated session has score undefined');

    console.log('✓ PASS: Persistence, resumption prevention, and enforcement state verified.\n');
  }

  // =====================================================================
  // TEST 9: Delayed IN_PROGRESS save after authoritative termination
  // =====================================================================
  console.log('--- TEST 9: Delayed IN_PROGRESS save after authoritative termination ---');
  {
    const sessId = `sess-stale-term-${Date.now()}`;
    const start = Date.now() - 100000;

    const initialSession: VivaSession = {
      id: sessId,
      studentId: 'student-stale-test',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'DEPTH',
      turns: [],
      transcript: [],
      integrityEvents: [],
    };
    db.saveSession(initialSession);

    // Authoritative termination occurs (e.g. 20s recovery expired)
    const termTime = start + 30000;
    const termRes = db.terminateSession(
      sessId,
      'Continuous 20-second recovery window elapsed without camera restoration.',
      'camera'
    );
    assert.strictEqual(termRes.success, true);
    const terminatedSession = db.getSession(sessId);
    assert.strictEqual(terminatedSession?.status, 'TERMINATED');
    assert.strictEqual(terminatedSession?.terminationReason, 'Continuous 20-second recovery window elapsed without camera restoration.');
    assert.strictEqual(terminatedSession?.terminatedDevice, 'camera');
    const termEndTime = terminatedSession?.endTime;
    assert.ok(termEndTime);

    // Stale in-flight client save arrives (e.g. late speech recognition transcript chunk)
    const staleClientSnapshot: VivaSession = {
      id: sessId,
      studentId: 'student-stale-test',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'DEPTH',
      endTime: undefined,
      turns: [],
      transcript: [{ id: 'seg-late', speaker: 'STUDENT', text: 'I was saying something before camera died', timestamp: termTime - 1000 }],
      integrityEvents: [],
    };

    const staleSaveRes = db.saveSession(staleClientSnapshot);
    assert.strictEqual(staleSaveRes.success, true);

    // Verify DB authoritative state was NOT reverted
    const afterStaleSave = db.getSession(sessId);
    assert.strictEqual(afterStaleSave?.status, 'TERMINATED', 'Status must remain TERMINATED despite stale IN_PROGRESS save');
    assert.strictEqual(afterStaleSave?.currentPhase, 'COMPLETE', 'Phase must remain COMPLETE');
    assert.strictEqual(afterStaleSave?.endTime, termEndTime, 'Finish timestamp must be strictly preserved');
    assert.strictEqual(afterStaleSave?.terminationReason, 'Continuous 20-second recovery window elapsed without camera restoration.');
    assert.strictEqual(afterStaleSave?.terminatedDevice, 'camera');
    assert.strictEqual(afterStaleSave?.enforcementStage, 'TERMINATED');
    assert.strictEqual(afterStaleSave?.transcript.length, 1, 'Late transcript segment was safely preserved');

    console.log('✓ PASS: Delayed IN_PROGRESS save strictly prevented from clobbering TERMINATED session.\n');
  }

  // =====================================================================
  // TEST 10: Delayed IN_PROGRESS save after normal completion
  // =====================================================================
  console.log('--- TEST 10: Delayed IN_PROGRESS save after normal completion ---');
  {
    const sessId = `sess-stale-comp-${Date.now()}`;
    const start = Date.now() - 500000;
    const end = Date.now() - 100000;

    const t1: VivaTurn = {
      id: 't-comp-1',
      question: questionBank[0],
      answer: {
        text: 'A process has its own address space, threads share memory.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          reason: 'Correct concept.',
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 60000,
    };

    const completedSession: VivaSession = {
      id: sessId,
      studentId: 'student-comp-stale',
      startTime: start,
      endTime: end,
      currentPhase: 'COMPLETE',
      status: 'COMPLETED',
      turns: [t1],
      transcript: [],
      integrityEvents: [],
    };
    db.saveSession(completedSession);

    const loadedCompleted = db.getSession(sessId);
    assert.strictEqual(loadedCompleted?.status, 'COMPLETED');
    assert.ok(loadedCompleted?.score);
    const completedScore = loadedCompleted.score.totalScore;

    // Stale client write arrives with IN_PROGRESS snapshot
    const staleSnapshot: VivaSession = {
      id: sessId,
      studentId: 'student-comp-stale',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      endTime: undefined,
      turns: [t1],
      transcript: [],
      integrityEvents: [],
    };
    const staleRes = db.saveSession(staleSnapshot);
    assert.strictEqual(staleRes.success, true);

    const afterStale = db.getSession(sessId);
    assert.strictEqual(afterStale?.status, 'COMPLETED', 'Completed session must NOT revert to IN_PROGRESS');
    assert.strictEqual(afterStale?.currentPhase, 'COMPLETE');
    assert.strictEqual(afterStale?.endTime, end, 'Completion endTime must be preserved');
    assert.strictEqual(afterStale?.score?.totalScore, completedScore, 'Score must be preserved');

    // Late termination event must also be rejected
    const lateTermRes = db.terminateSession(sessId, 'Late camera glitch', 'camera');
    assert.strictEqual(lateTermRes.success, true);
    const afterLateTerm = db.getSession(sessId);
    assert.strictEqual(afterLateTerm?.status, 'COMPLETED', 'Completed session cannot be retroactively terminated');

    console.log('✓ PASS: Normal completion protected against stale saves and late termination events.\n');
  }

  // =====================================================================
  // TEST 11: Real Screen Recording Session Consistency (2734f283-a280-4bf8-9919-51b365df083a)
  // =====================================================================
  console.log('--- TEST 11: Real Screen Recording Session Consistency ---');
  {
    // Seed and verify session 2734f283-a280-4bf8-9919-51b365df083a
    const t1: VivaTurn = {
      id: '9a4709ec-044d-45e1-9450-2e5276b09492',
      question: questionBank[0], // os-1
      answer: {
        text: 'a process is a program in execution where is a thread is the smallest unit of process process has its own memory location where is thread share the resources in of memory',
        evaluation: {
          level: 'STRONG',
          score: 4,
          matchedConcepts: ['process is a program in execution', 'thread is a lightweight unit of execution', 'threads share memory/resources'],
          missingConcepts: ['process has its own memory space'],
          reason: 'Excellent answer. You correctly identified 3 core concepts.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: 1791980983955,
    };

    const t2: VivaTurn = {
      id: '304d1448-246e-4974-be59-1aae3a6a3382',
      question: questionBank[1], // os-2
      answer: {
        text: 'deadlock occur when when two conditions are waiting for one another two execute the main there are four condition required for deadlock to occur is first one is hold on wait second wait second third no Crimson 4th promotion',
        evaluation: {
          level: 'WEAK',
          score: 1,
          matchedConcepts: ['hold and wait'],
          missingConcepts: ['mutual exclusion', 'no preemption', 'circular wait'],
          reason: 'The answer lacked the necessary core concepts. We expected concepts like: mutual exclusion, no preemption.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: 1791981026882,
    };

    const screenRecordingSession: VivaSession = {
      id: '2734f283-a280-4bf8-9919-51b365df083a',
      studentId: 'student-123',
      startTime: 1791980960317,
      endTime: 1791981040414,
      status: 'TERMINATED',
      currentPhase: 'COMPLETE',
      terminationReason: 'Continuous 20-second recovery window elapsed without required device restoration.',
      terminatedDevice: 'camera',
      turns: [t1, t2],
      transcript: [],
      integrityEvents: [],
      mandatoryReview: true,
      enforcementStage: 'TERMINATED',
    };

    db.saveSession(screenRecordingSession);
    const realSession = db.getSession('2734f283-a280-4bf8-9919-51b365df083a');
    assert.ok(realSession);

    assert.strictEqual(realSession.id, '2734f283-a280-4bf8-9919-51b365df083a');
    assert.strictEqual(realSession.studentId, 'student-123');
    assert.strictEqual(realSession.status, 'TERMINATED');
    assert.strictEqual(realSession.currentPhase, 'COMPLETE');
    assert.strictEqual(
      realSession.terminationReason,
      'Continuous 20-second recovery window elapsed without required device restoration.'
    );
    assert.strictEqual(realSession.terminatedDevice, 'camera');
    assert.strictEqual(realSession.turns.length, 2);
    assert.strictEqual(realSession.score?.totalScore, 33, 'Persisted score must be exactly 33/100');

    // Check rubric breakdown
    assert.strictEqual(realSession.score?.conceptualUnderstanding.score, 3);
    assert.strictEqual(realSession.score?.depthAndReasoning.score, 0);
    assert.strictEqual(realSession.score?.problemSolving.score, 1);
    assert.strictEqual(realSession.score?.practicalKnowledge.score, 1);
    assert.strictEqual(realSession.score?.communication.score, 4);

    // Verify policy evaluation agrees
    const policy = integrityPolicyService.evaluatePolicy(realSession);
    assert.strictEqual(policy.stage, 'TERMINATED');
    assert.strictEqual(policy.mandatoryReview, true);
    assert.strictEqual(policy.incidentCount, 0);

    // Verify that saving a stale copy cannot corrupt this real record
    const staleCopy: VivaSession = {
      ...realSession,
      status: 'IN_PROGRESS',
      endTime: undefined,
    };
    db.saveSession(staleCopy);
    const reloaded = db.getSession('2734f283-a280-4bf8-9919-51b365df083a');
    assert.strictEqual(reloaded?.status, 'TERMINATED', 'Real session cannot be corrupted by stale save');
    assert.strictEqual(reloaded?.score?.totalScore, 33);
    assert.strictEqual(reloaded?.endTime, realSession.endTime);

    console.log('✓ PASS: Real Chrome screen recording session (33/100, camera termination) verified.\n');
  }

  // =====================================================================
  // TEST 12: Explicit Faculty Restart Authorization
  // =====================================================================
  console.log('--- TEST 12: Explicit Faculty Restart Authorization ---');
  {
    const sessId = `sess-restart-auth-${Date.now()}`;
    const start = Date.now() - 100000;

    const termSession: VivaSession = {
      id: sessId,
      studentId: 'student-appeal',
      startTime: start,
      status: 'TERMINATED',
      currentPhase: 'COMPLETE',
      endTime: start + 30000,
      terminationReason: 'Hardware disconnect',
      enforcementStage: 'TERMINATED',
      mandatoryReview: true,
      turns: [],
      transcript: [],
      integrityEvents: [],
    };
    db.saveSession(termSession);

    // Stale client save fails to restart
    const staleSave = db.saveSession({ ...termSession, status: 'IN_PROGRESS', endTime: undefined });
    assert.strictEqual(db.getSession(sessId)?.status, 'TERMINATED');

    // Legitimate faculty decision authorizing restart
    const restartDecision: SessionFacultyDecision = {
      decision: 'RESTART_REQUESTED',
      type: 'RESTART_REQUESTED',
      evaluatorId: 'Dean Lovelace',
      reason: 'Hardware failure verified via device logs. Technical restart granted.',
      justification: 'External webcam was unplugged accidentally.',
      timestamp: Date.now(),
    };

    const facultyRes = db.saveSessionFacultyDecision(sessId, restartDecision);
    assert.strictEqual(facultyRes.success, true);

    const restartedSession = db.getSession(sessId);
    assert.strictEqual(restartedSession?.status, 'IN_PROGRESS', 'Only authorized faculty decision can restart session');
    assert.strictEqual(restartedSession?.currentPhase, 'WARMUP');
    assert.strictEqual(restartedSession?.enforcementStage, 'NORMAL');
    assert.strictEqual(restartedSession?.terminationReason, undefined);

    console.log('✓ PASS: Faculty restart authorization works strictly through explicit workflow.\n');
  }

  console.log('==================================================================');
  console.log('ALL 12 SESSION LIFECYCLE & AUDIT REGRESSION TESTS PASSED!');
  console.log('==================================================================');
}

runSessionLifecycleAuditTests().catch((err) => {
  console.error('\n❌ AUDIT REGRESSION TEST FAILED:', err);
  process.exit(1);
});
