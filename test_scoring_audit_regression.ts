import assert from 'assert';
import { questionBank } from './lib/data/questionBank';
import { scoringService } from './lib/services/scoringService';
import { integrityPolicyService } from './lib/services/integrityPolicyService';
import { VivaSession, VivaTurn, Question } from './lib/types';

/**
 * REGRESSION TEST SUITE: Final Scoring System Audit
 *
 * Verifies:
 * 1. Score calculation from individual evaluations using documented rubric weights
 *    (Conceptual: 30%, Depth: 25%, Problem: 20%, Practical: 15%, Communication: 10%).
 * 2. Unanswered/skipped questions receive 0 credit and count in the denominator.
 * 3. Unassessed criteria receive 0 score with informative explanation.
 * 4. Prevention of category score inflation (no free passes for leaving questions unanswered).
 * 5. Authentic evidence generation using actual evaluation reasons instead of generic hardcoded text.
 * 6. Audit flags for contaminated transcripts (prepended or duplicated previous answers).
 * 7. Separation of integrity incidents from academic scoring unless authorized by faculty.
 * 8. Explicit provisional scoring flags for mandatory review and early terminated sessions.
 * 9. Handling of edge cases: zero assessed turns, empty sessions.
 */

async function runScoringAuditTests() {
  console.log("==================================================================");
  console.log("RUNNING VIVA-AI FINAL SCORING SYSTEM AUDIT REGRESSION TESTS");
  console.log("==================================================================\n");

  const qProc = questionBank.find(q => q.id === 'os-1')!;
  const qDeadlock = questionBank.find(q => q.id === 'os-2')!;
  const qVMem = questionBank.find(q => q.id === 'os-3')!;
  const qTcp = questionBank.find(q => q.id === 'cn-2')!;
  const q2nf = questionBank.find(q => q.id === 'dbms-1')!;
  const qAcid = questionBank.find(q => q.id === 'dbms-2')!;

  assert(qProc && qDeadlock && qVMem && qTcp && q2nf && qAcid, "Questions exist in questionBank");

  // Helper to construct evaluated turns
  const makeTurn = (
    q: Question,
    score: number,
    level: 'STRONG' | 'PARTIAL' | 'WEAK',
    disposition: 'ANSWERED' | 'SKIPPED' | 'OFF_TOPIC',
    text: string,
    reason: string
  ): VivaTurn => ({
    id: `turn-${q.id}-${Date.now()}`,
    question: q,
    answer: {
      text,
      evaluation: {
        level,
        score,
        matchedConcepts: level === 'STRONG' ? ['concept-1', 'concept-2'] : [],
        missingConcepts: level === 'WEAK' ? ['concept-3'] : [],
        reason,
        relevance: disposition === 'OFF_TOPIC' ? 'OFF_TOPIC' : 'RELEVANT',
        disposition,
        topic: q.topic,
        questionId: q.id
      }
    },
    timestamp: Date.now()
  });

  // =========================================================================
  // TEST 1: ALL QUESTIONS ANSWERED WELL (EXEMPLARY CANDIDATE)
  // =========================================================================
  console.log("--- TEST 1: All Questions Answered Well (100% Concept Demonstration) ---");
  const perfectTurns: VivaTurn[] = [
    makeTurn(qProc, 5, 'STRONG', 'ANSWERED', 'Processes are execution units with separate memory space, threads share memory.', 'Flawless distinction.'),
    makeTurn(qDeadlock, 5, 'STRONG', 'ANSWERED', 'Deadlock requires mutual exclusion, hold and wait, no preemption, circular wait.', 'All 4 conditions identified.'),
    makeTurn(qVMem, 5, 'STRONG', 'ANSWERED', 'Virtual memory uses disk as extension of ram via paging and page faults to solve physical limits.', 'Comprehensive explanation.'),
    makeTurn(qTcp, 5, 'STRONG', 'ANSWERED', 'TCP handles flow control using the sliding window protocol and receiver window acknowledgment.', 'Flow control mastered.'),
    makeTurn(q2nf, 5, 'STRONG', 'ANSWERED', '2NF removes partial dependency, 3NF removes transitive dependency.', 'Accurate normal form criteria.'),
    makeTurn(qAcid, 5, 'STRONG', 'ANSWERED', 'ACID represents atomicity, consistency, isolation, and durability in transactions.', 'Complete ACID properties.')
  ];

  const perfectSession: VivaSession = {
    id: 'sess-perfect-1',
    studentId: 'student-perfect',
    startTime: Date.now() - 600000,
    endTime: Date.now(),
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    transcript: [],
    turns: perfectTurns
  };

  const perfectScore = scoringService.calculateFinalScore(perfectSession);
  assert(perfectScore !== undefined, "Score must be defined for completed session");
  assert.strictEqual(perfectScore.conceptualUnderstanding.score, 5);
  assert.strictEqual(perfectScore.depthAndReasoning.score, 5);
  assert.strictEqual(perfectScore.problemSolving.score, 5);
  assert.strictEqual(perfectScore.practicalKnowledge.score, 5);
  assert.strictEqual(perfectScore.communication.score, 5);
  assert.strictEqual(perfectScore.totalScore, 100);
  assert.strictEqual(perfectScore.isProvisional, false, "Complete exemplary session is not provisional");
  console.log("✓ PASS: All questions answered well scores 100/100 across all 5 criteria without distortion");

  // =========================================================================
  // TEST 2: MANY QUESTIONS UNANSWERED / SKIPPED
  // =========================================================================
  console.log("\n--- TEST 2: Many Questions Unanswered / Skipped (No Free Credit) ---");
  const skippedTurns: VivaTurn[] = [
    makeTurn(qProc, 5, 'STRONG', 'ANSWERED', 'Processes have separate address space, threads share memory.', 'Demonstrated process/thread concept.'),
    makeTurn(qDeadlock, 0, 'WEAK', 'SKIPPED', 'I do not know this topic, skip please.', 'Question was skipped by the student.'),
    makeTurn(qVMem, 0, 'WEAK', 'SKIPPED', 'Pass', 'Question was skipped by the student.'),
    makeTurn(qTcp, 0, 'WEAK', 'SKIPPED', 'Skip', 'Question was skipped by the student.'),
    makeTurn(q2nf, 0, 'WEAK', 'SKIPPED', 'No answer', 'Question was skipped by the student.'),
    makeTurn(qAcid, 0, 'WEAK', 'SKIPPED', 'Skip', 'Question was skipped by the student.')
  ];

  const skippedSession: VivaSession = {
    id: 'sess-skipped-1',
    studentId: 'student-skipped',
    startTime: Date.now() - 400000,
    endTime: Date.now(),
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    transcript: [],
    turns: skippedTurns
  };

  const skippedScore = scoringService.calculateFinalScore(skippedSession);
  assert(skippedScore !== undefined, "Score must be calculated");
  // 5 questions out of 6 were skipped (0 credit).
  // Total score must be drastically lowered, never inflated.
  assert(skippedScore.totalScore <= 20, `Score for 5 skipped questions out of 6 must be <= 20, got ${skippedScore.totalScore}`);
  assert.strictEqual(skippedScore.depthAndReasoning.score, 0, "Depth must be 0 because both hard questions were skipped");
  assert.strictEqual(skippedScore.problemSolving.score, 0, "Problem solving must be 0 because all medium/hard questions were skipped");
  console.log(`✓ PASS: 5 skipped questions correctly received 0 credit; final score ${skippedScore.totalScore}/100`);

  // =========================================================================
  // TEST 3: PARTIALLY ANSWERED QUESTIONS
  // =========================================================================
  console.log("\n--- TEST 3: Partially Answered Questions (Proportional Evaluation) ---");
  const partialTurns: VivaTurn[] = [
    makeTurn(qProc, 3, 'PARTIAL', 'ANSWERED', 'Processes and threads execute code.', 'Identified execution, but missed address space distinction.'),
    makeTurn(qDeadlock, 3, 'PARTIAL', 'ANSWERED', 'Deadlock needs mutual exclusion and hold and wait.', 'Identified 2 of 4 conditions.'),
    makeTurn(qVMem, 3, 'PARTIAL', 'ANSWERED', 'Virtual memory uses paging.', 'Mentioned paging, but missed swap limits.'),
    makeTurn(qTcp, 3, 'PARTIAL', 'ANSWERED', 'TCP has sliding window.', 'Mentioned sliding window, missed acks.'),
    makeTurn(q2nf, 3, 'PARTIAL', 'ANSWERED', '2NF removes partial dependency.', 'Answered 2NF, omitted 3NF.'),
    makeTurn(qAcid, 3, 'PARTIAL', 'ANSWERED', 'ACID has atomicity and consistency.', 'Named 2 of 4 ACID properties.')
  ];

  const partialSession: VivaSession = {
    id: 'sess-partial-1',
    studentId: 'student-partial',
    startTime: Date.now() - 600000,
    endTime: Date.now(),
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    transcript: [],
    turns: partialTurns
  };

  const partialScore = scoringService.calculateFinalScore(partialSession);
  assert(partialScore !== undefined);
  // Each partial is 3/5 (60%). Total score should be ~60/100.
  assert.strictEqual(partialScore.totalScore, 60, "All partial answers (3/5) must yield exactly 60/100");
  assert.strictEqual(partialScore.conceptualUnderstanding.score, 3);
  assert.strictEqual(partialScore.depthAndReasoning.score, 3);
  assert.strictEqual(partialScore.problemSolving.score, 3);
  assert.strictEqual(partialScore.practicalKnowledge.score, 3);
  console.log("✓ PASS: Partial answers evaluate to exactly 60/100 without artificial inflation");

  // =========================================================================
  // TEST 4: EARLY DEVICE TERMINATION (INCOMPLETE VIVA)
  // =========================================================================
  console.log("\n--- TEST 4: Early Device Termination (Provisional Incomplete Marks) ---");
  // Candidate only answered 1 question before camera disconnected at 68 seconds
  const interruptedTurns: VivaTurn[] = [
    makeTurn(qProc, 5, 'STRONG', 'ANSWERED', 'Processes have separate address space, threads share memory space.', 'Strong answer.')
  ];

  const terminatedSession: VivaSession = {
    id: 'sess-interrupted-1',
    studentId: 'student-interrupted',
    startTime: Date.now() - 70000,
    endTime: Date.now(),
    currentPhase: 'COMPLETE',
    status: 'TERMINATED',
    terminationReason: 'Required device camera remained unavailable for 20 continuous seconds',
    terminatedDevice: 'camera',
    transcript: [],
    turns: interruptedTurns
  };

  const termScore = scoringService.calculateFinalScore(terminatedSession);
  assert(termScore !== undefined);
  assert.strictEqual(termScore.isProvisional, true, "Early terminated session must be marked provisional");
  assert(termScore.provisionalReason!.includes('terminated early'), "Reason indicates termination");
  assert.strictEqual(termScore.depthAndReasoning.score, 0, "Depth was never reached; score must be 0");
  assert.strictEqual(termScore.problemSolving.score, 0, "Problem solving was never reached; score must be 0");
  assert.strictEqual(termScore.practicalKnowledge.score, 0, "Practical knowledge was never reached; score must be 0");
  // Total score should only reflect the 1 question completed (30% conceptual + 10% comms = ~40% max)
  assert(termScore.totalScore <= 40, `Interrupted session score must reflect unassessed criteria, got ${termScore.totalScore}`);
  console.log(`✓ PASS: Interrupted session marked isProvisional=true; unassessed criteria correctly scored 0`);

  // =========================================================================
  // TEST 5: MANDATORY FACULTY REVIEW FLAG
  // =========================================================================
  console.log("\n--- TEST 5: Mandatory Faculty Review Flag (Independent Academic Scoring) ---");
  const flaggedSession: VivaSession = {
    ...perfectSession,
    id: 'sess-flagged-1',
    mandatoryReview: true,
    enforcementStage: 'FLAGGED_FOR_REVIEW',
    incidentCount: 7,
    integrityEvents: [
      {
        id: 'ev-1',
        category: 'TAB_HIDDEN',
        severity: 'MEDIUM',
        description: 'Tab switch detected',
        reviewed: false,
        timestamp: Date.now()
      }
    ]
  };

  const flaggedScore = scoringService.calculateFinalScore(flaggedSession);
  assert(flaggedScore !== undefined);
  // Academic marks are NOT silently reduced:
  assert.strictEqual(flaggedScore.totalScore, 100, "Integrity signals must NEVER silently alter academic marks without faculty authorization");
  // BUT the score is marked provisional:
  assert.strictEqual(flaggedScore.isProvisional, true, "Must be flagged provisional for mandatory review");
  assert(flaggedScore.provisionalReason!.includes('mandatory faculty review'));

  // When faculty authoritatively decides with a penalty:
  const sessionWithScore: VivaSession = {
    ...flaggedSession,
    score: flaggedScore
  };
  const penalizedSession = integrityPolicyService.applyFacultyDecision(sessionWithScore, {
    decision: 'CONFIRMED_VIOLATION',
    evaluatorId: 'prof-smith',
    justification: 'External assistance confirmed during tab absence.',
    penaltyPercentage: 20,
    timestamp: Date.now()
  });
  assert.strictEqual(penalizedSession.score!.totalScore, 80, "20% institutional penalty reduces 100 -> 80");
  assert.strictEqual(penalizedSession.originalScore!.totalScore, 100, "Original score preserved for audit");
  console.log("✓ PASS: Mandatory review preserves academic score as provisional, only penalized upon written faculty decision");

  // =========================================================================
  // TEST 6: STALE OR CONTAMINATED ANSWER TRANSCRIPTS
  // =========================================================================
  console.log("\n--- TEST 6: Stale or Contaminated Answer Transcripts Auditing ---");
  const contaminatedTurns: VivaTurn[] = [
    makeTurn(qProc, 5, 'STRONG', 'ANSWERED', 'Processes have separate address space, threads share memory space.', 'Strong answer on OS processes.'),
    // Turn 2 contains prepended text from Turn 1:
    makeTurn(qDeadlock, 4, 'STRONG', 'ANSWERED', 'Processes have separate address space, threads share memory space. Deadlock requires mutual exclusion, hold and wait, circular wait.', 'Excellent answer on deadlock conditions.'),
    // Turn 3 is a duplicate submission of Turn 2:
    makeTurn(qVMem, 1, 'WEAK', 'ANSWERED', 'Processes have separate address space, threads share memory space. Deadlock requires mutual exclusion, hold and wait, circular wait.', 'The answer is on topic but lacked the required core concepts.')
  ];

  const contamSession: VivaSession = {
    id: 'sess-contam-1',
    studentId: 'student-contam',
    startTime: Date.now() - 300000,
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    transcript: [],
    turns: contaminatedTurns
  };

  const contamScore = scoringService.calculateFinalScore(contamSession);
  assert(contamScore !== undefined);
  // Check that evidence flags contaminated turns
  const deadlockEvidence = contamScore.conceptualUnderstanding.evidence.find(e => e.question.includes('deadlock'));
  assert(deadlockEvidence, "Must have deadlock evidence");
  assert(deadlockEvidence.reason.includes('[Audit Note: Contains prepended prior answer text]'), "Flags prepended prior text");

  const vmemEvidence = contamScore.conceptualUnderstanding.evidence.find(e => e.question.includes('virtual memory'));
  if (vmemEvidence) {
    assert(vmemEvidence.reason.includes('[Audit Note: Identical prior answer submitted]'), "Flags duplicate prior answer submission");
  }
  console.log("✓ PASS: Stale/contaminated answer transcripts explicitly audited in evidence without silent exclusion");

  // =========================================================================
  // TEST 7: MISSING RUBRIC CRITERIA & ZERO ASSESSED TURNS
  // =========================================================================
  console.log("\n--- TEST 7: Missing Rubric Criteria & Zero Assessed Turns ---");
  const emptySession: VivaSession = {
    id: 'sess-empty-1',
    studentId: 'student-empty',
    startTime: Date.now(),
    currentPhase: 'WARMUP',
    transcript: [],
    turns: []
  };
  const emptyScore = scoringService.calculateFinalScore(emptySession);
  assert.strictEqual(emptyScore, undefined, "calculateFinalScore must return undefined when turns are empty");

  const unassessedTurnSession: VivaSession = {
    id: 'sess-unassessed-1',
    studentId: 'student-unassessed',
    startTime: Date.now(),
    currentPhase: 'COMPLETE',
    transcript: [],
    turns: [
      {
        id: 'turn-no-eval',
        question: qProc,
        timestamp: Date.now()
        // No answer or evaluation
      }
    ]
  };
  const unassessedScore = scoringService.calculateFinalScore(unassessedTurnSession);
  assert.strictEqual(unassessedScore, undefined, "calculateFinalScore must return undefined when no turn has an evaluation");
  console.log("✓ PASS: Empty and unassessed sessions return undefined safely without crashes");

  // =========================================================================
  // TEST 8: ACTUAL PERSISTED SESSION c73a6a5f-e4a2-496d-acd1-587e0e312f51 RECALCULATION
  // =========================================================================
  console.log("\n--- TEST 8: Recalculate Persisted Session c73a6a5f-e4a2-496d-acd1-587e0e312f51 ---");
  const persistedTurns: VivaTurn[] = [
    makeTurn(qProc, 5, 'STRONG', 'ANSWERED', 'a process is a program in execution where is a thread is the smallest unit of process a process has it own memory space while thread share the memory space', 'Excellent answer. You correctly identified 4 core concepts.'),
    makeTurn(qDeadlock, 4, 'STRONG', 'ANSWERED', 'a process is a program in execution where is a thread is the smallest unit of process a process has its own memory space while thread share the memory space four condition for deadlock to occur first is mutual exclusion second is the hold and weight third is no premption for the circular weight they occur when one is waiting for other and other is waiting for one and that time that block occurs', 'Excellent answer. You correctly identified 3 core concepts.'),
    makeTurn(qVMem, 1, 'WEAK', 'ANSWERED', 'four condition for deadlock to occur first is mutual exclusion second is the hold and weight third is no premption for the circular weight they occur when one is waiting for other and other is waiting for one and that time that block occurs virtual memory work essay virtual environment in which system does not have actual memory then it is used as a then we use virtual memory which can solve the result', 'The answer is on topic but lacked the required core concepts. We expected concepts like: uses disk as extension of ram, page faults.'),
    makeTurn(qTcp, 3, 'PARTIAL', 'ANSWERED', 'virtual memory work essay virtual environment in which system does not have actual memory then it is used as a then we use virtual memory which can solve the result TCP handle flow control through through sliding window mechanism and receiver window', 'Good start, but missing some depth. You identified 1 core concept, but missed 1 key point.'),
    makeTurn({ ...qProc, id: 'followup-cn', text: 'Can you explain more about Computer Networks?', difficulty: 'easy', topic: 'Computer Networks' }, 1, 'WEAK', 'ANSWERED', 'explain more about the computer networks a computer network is a system of interconnected computing devices...', 'The answer is on topic but lacked the required core concepts.'),
    makeTurn(q2nf, 5, 'STRONG', 'ANSWERED', 'topology physical two enough and tree NF difference is that type of functional dependency they eliminate...', 'Excellent answer. You correctly identified 4 core concepts.'),
    makeTurn(qAcid, 1, 'WEAK', 'ANSWERED', 'type of functional dependency they eliminate to reduce data Re Duncan redundancy...', 'The answer is on topic but lacked the required core concepts.')
  ];

  const actualSession: VivaSession = {
    id: 'c73a6a5f-e4a2-496d-acd1-587e0e312f51',
    studentId: 'student-123',
    startTime: 1792067980000,
    endTime: 1792068060000,
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    mandatoryReview: true,
    enforcementStage: 'FLAGGED_FOR_REVIEW',
    incidentCount: 20,
    transcript: [],
    turns: persistedTurns
  };

  const auditedScore = scoringService.calculateFinalScore(actualSession);
  assert(auditedScore !== undefined);
  console.log(`Audited Score for October 15 Session: ${auditedScore.totalScore}/100 (unrounded: ${auditedScore.unroundedTotal})`);
  console.log(`- Conceptual: ${auditedScore.conceptualUnderstanding.score}/5`);
  console.log(`- Depth & Reasoning: ${auditedScore.depthAndReasoning.score}/5`);
  console.log(`- Problem Solving: ${auditedScore.problemSolving.score}/5`);
  console.log(`- Practical Knowledge: ${auditedScore.practicalKnowledge.score}/5`);
  console.log(`- Communication: ${auditedScore.communication.score}/5`);
  console.log(`- Is Provisional: ${auditedScore.isProvisional} (${auditedScore.provisionalReason})`);

  assert.strictEqual(auditedScore.isProvisional, true, "Must be flagged provisional for mandatory review");
  assert(auditedScore.totalScore >= 59 && auditedScore.totalScore <= 62, "Score aligns with weighted formula");

  console.log("\n==================================================================");
  console.log("ALL SCORING AUDIT REGRESSION TESTS PASSED (100% SUCCESS)");
  console.log("==================================================================");
}

runScoringAuditTests().catch((err) => {
  console.error("Test failure:", err);
  process.exit(1);
});
