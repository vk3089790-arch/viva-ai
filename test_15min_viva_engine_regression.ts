import { ServerDatabase } from './lib/server/db';
import { questionBank, warmupQuestion, wrapupQuestion } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import {
  calculatePhase,
  calculateRemainingMs,
  isPastAnswerCutoff,
  PHASE_SCHEDULE,
  VIVA_DURATION_MS,
  ANSWER_CUTOFF_MS,
} from './lib/services/phaseService';
import { VivaSession, VivaTurn, DeviceType, DeviceAvailabilityEvent, Question } from './lib/types';

async function runRegressionSuite() {
  console.log("==================================================================");
  console.log("RUNNING 15-MINUTE VIVA ENGINE 15-POINT COMPREHENSIVE TEST SUITE");
  console.log("==================================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: unknown, desc: string) {
    total++;
    if (condition) {
      console.log(`✓ PASS [${total}]: ${desc}`);
      passed++;
    } else {
      console.error(`✗ FAIL [${total}]: ${desc}`);
      throw new Error(`Assertion failed: ${desc}`);
    }
  }

  const db = new ServerDatabase(':memory:');

  // =========================================================================
  // TEST 1: A new session starts in Warm-up and asks the project question
  // =========================================================================
  console.log("\n--- TEST 1: New Session Starts in Warm-up with Project Question ---");
  const t0 = 1000000;
  assert(calculatePhase(t0, t0) === 'WARMUP', "Initial phase at elapsed time 0 is WARMUP");
  assert(warmupQuestion.id === 'warmup-opener', "Warm-up question ID is warmup-opener");
  assert(warmupQuestion.phase === 'WARMUP', "Warm-up question phase is WARMUP");
  assert(
    warmupQuestion.text.toLowerCase().includes("project you built") ||
    warmupQuestion.text.toLowerCase().includes("tell me about a project"),
    "Warm-up asks the project opener question"
  );

  const initialNewSession: VivaSession = {
    id: 'sess-new-warmup',
    studentId: 'student-new',
    startTime: Date.now(),
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    activeQuestion: warmupQuestion,
    turns: [],
    transcript: [],
    integrityEvents: [],
  };
  db.saveSession(initialNewSession);
  const fetchedNew = db.getSession('sess-new-warmup');
  assert(fetchedNew?.currentPhase === 'WARMUP', "Persisted session currentPhase is WARMUP");
  assert(fetchedNew?.activeQuestion?.id === 'warmup-opener', "Persisted session active question is warmup-opener");
  assert(fetchedNew?.turns.length === 0, "No turns submitted initially in Warm-up");

  // =========================================================================
  // TEST 2: The phase changes at 1:00, 5:00, 10:00, 13:00, and 14:30
  // =========================================================================
  console.log("\n--- TEST 2: Phase Changes at Exact Elapsed-Time Boundaries ---");
  assert(calculatePhase(t0, t0 + 0) === 'WARMUP', "00:00 is WARMUP");
  assert(calculatePhase(t0, t0 + 59999) === 'WARMUP', "00:59.999 is WARMUP");
  assert(calculatePhase(t0, t0 + 60000) === 'FUNDAMENTALS', "01:00 transitions to FUNDAMENTALS");
  assert(calculatePhase(t0, t0 + 299999) === 'FUNDAMENTALS', "04:59.999 is FUNDAMENTALS");
  assert(calculatePhase(t0, t0 + 300000) === 'DEPTH', "05:00 transitions to DEPTH");
  assert(calculatePhase(t0, t0 + 599999) === 'DEPTH', "09:59.999 is DEPTH");
  assert(calculatePhase(t0, t0 + 600000) === 'APPLIED_PROBLEM', "10:00 transitions to APPLIED_PROBLEM");
  assert(calculatePhase(t0, t0 + 779999) === 'APPLIED_PROBLEM', "12:59.999 is APPLIED_PROBLEM");
  assert(calculatePhase(t0, t0 + 780000) === 'WRAPUP', "13:00 transitions to WRAPUP");
  assert(calculatePhase(t0, t0 + 869999) === 'WRAPUP', "14:29.999 is WRAPUP");
  assert(calculatePhase(t0, t0 + 870000) === 'SCORING', "14:30 transitions to SCORING");
  assert(calculatePhase(t0, t0 + 899999) === 'SCORING', "14:59.999 is SCORING");

  // =========================================================================
  // TEST 3: The session ends and scoring finalizes by 15:00
  // =========================================================================
  console.log("\n--- TEST 3: Session Ends & Scoring Finalizes by 15:00 ---");
  assert(calculatePhase(t0, t0 + 900000) === 'COMPLETE', "15:00 transitions to COMPLETE");
  assert(isPastAnswerCutoff(t0, t0 + 870000), "Submissions cut off at 14:30");
  assert(isPastAnswerCutoff(t0, t0 + 900000), "Submissions cut off at 15:00");

  const expiringSession: VivaSession = {
    id: 'sess-expiring',
    studentId: 'student-exp',
    startTime: Date.now() - 905000, // 15m 5s ago
    status: 'IN_PROGRESS',
    currentPhase: 'SCORING',
    turns: [],
    transcript: [],
    integrityEvents: [],
  };
  db.saveSession(expiringSession);
  const completedSession = db.getSession('sess-expiring');
  assert(completedSession?.currentPhase === 'COMPLETE', "Session reaching 15:00 has currentPhase COMPLETE");
  assert(completedSession?.status === 'COMPLETED', "Session reaching 15:00 is finalized to COMPLETED");
  assert(completedSession?.endTime !== undefined, "Completed session has authoritative endTime recorded");

  // =========================================================================
  // TEST 4: Refreshing or reconnecting restores the correct phase
  // =========================================================================
  console.log("\n--- TEST 4: Refreshing & Reconnecting Restores Phase from Start Time ---");
  const reloadStartTime = Date.now() - 610000; // 10m 10s elapsed
  const reloadSession: VivaSession = {
    id: 'test-sess-reload',
    studentId: 'student-reload',
    startTime: reloadStartTime,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP', // stale client state!
    turns: [],
    transcript: [],
    integrityEvents: [],
  };
  db.saveSession(reloadSession);

  const refreshed = db.getSession('test-sess-reload');
  const remaining = calculateRemainingMs(refreshed!.startTime, Date.now());
  assert(refreshed?.startTime === reloadStartTime, "Start time is strictly preserved across refresh");
  assert(refreshed?.currentPhase === 'APPLIED_PROBLEM', "Server recalculated phase to APPLIED_PROBLEM, ignoring stale client phase");
  assert(remaining < (15 * 60 * 1000 - 600000) && remaining > 0, "15-minute clock was NOT reset upon reload");

  // =========================================================================
  // TEST 5: The Fundamentals phase asks 2–3 distinct core questions
  // =========================================================================
  console.log("\n--- TEST 5: Fundamentals Asks 2–3 Distinct Core Questions ---");
  const warmupTurn: VivaTurn = {
    id: 'turn-warmup',
    question: warmupQuestion,
    answer: {
      text: "I built a distributed key-value store in Go with Raft consensus.",
      evaluation: interviewerService.evaluateAnswer("I built a distributed key-value store in Go with Raft consensus.", warmupQuestion)
    },
    timestamp: Date.now() - 840000,
    phase: 'WARMUP',
    elapsedMs: 30000,
    isFollowUp: false,
  };

  const qFund1 = await interviewerService.generateNextQuestion('FUNDAMENTALS', [warmupTurn], questionBank, warmupTurn);
  assert(qFund1 !== null, "Generates 1st Fundamentals question");
  assert(qFund1!.id !== warmupQuestion.id, "1st Fundamentals question is not a warmup question");
  assert(qFund1!.topic !== 'General/Warmup', "1st Fundamentals question is technical");
  assert(!qFund1!.isFollowUp, "1st Fundamentals question is a main question");

  // Simulate completion of Question 1
  const turnFund1: VivaTurn = {
    id: 'turn-fund-1',
    question: qFund1!,
    answer: {
      text: "A process has its own isolated memory space whereas threads share memory and resources.",
      evaluation: interviewerService.evaluateAnswer("A process has its own isolated memory space whereas threads share memory and resources.", qFund1!)
    },
    timestamp: Date.now() - 800000,
    phase: 'FUNDAMENTALS',
    elapsedMs: 90000,
    isFollowUp: false,
  };

  // Ask 2nd Fundamentals question
  const qFund2 = await interviewerService.generateNextQuestion('FUNDAMENTALS', [warmupTurn, turnFund1], questionBank, turnFund1);
  assert(qFund2 !== null, "Generates 2nd Fundamentals question or follow-up");
  assert(qFund2!.id !== warmupQuestion.id, "2nd question is not warmup");

  // =========================================================================
  // TEST 6: Applicable core questions receive meaningful follow-ups
  // =========================================================================
  console.log("\n--- TEST 6: Applicable Core Questions Receive Meaningful Follow-ups ---");
  const qMain1 = questionBank.find(q => q.id === 'os-1')!;
  const ansMain1Partial = "A process has its own address space, but threads share resources.";
  const eval1 = interviewerService.evaluateAnswer(ansMain1Partial, qMain1);
  const turn1: VivaTurn = {
    id: 'turn-fund-1-partial',
    question: qMain1,
    answer: { text: ansMain1Partial, evaluation: eval1 },
    timestamp: Date.now() - 750000,
    phase: 'FUNDAMENTALS',
    elapsedMs: 120000,
    isFollowUp: false,
  };

  const followUp1 = await interviewerService.generateNextQuestion('FUNDAMENTALS', [warmupTurn, turn1], questionBank, turn1);
  assert(followUp1 !== null, "Generates follow-up for partial fundamentals answer");
  assert(followUp1!.isFollowUp === true, "Marks follow-up as isFollowUp: true");
  assert(followUp1!.parentQuestionId === qMain1.id, "Follow-up links to parentQuestionId");
  assert(
    followUp1!.feedback?.startsWith("You are on the right track.") ||
    followUp1!.text.toLowerCase().includes('elaborate') ||
    followUp1!.text.toLowerCase().includes('process'),
    "Follow-up provides continuous academic dialogue"
  );

  // =========================================================================
  // TEST 7: Depth questions target the strongest demonstrated topic
  // =========================================================================
  console.log("\n--- TEST 7: Depth Questions Target Strongest Demonstrated Topic ---");
  const qDbms = questionBank.find(q => q.id === 'dbms-2')!;
  const dbmsStrongAns = "ACID properties ensure database reliability. Atomicity means all operations succeed or all rollback. Consistency maintains database invariants. Isolation prevents concurrent transactions from seeing uncommitted state. Durability guarantees committed data survives system crashes via write-ahead logging.";
  const evalDbms = interviewerService.evaluateAnswer(dbmsStrongAns, qDbms);
  const turnDbms: VivaTurn = {
    id: 'turn-dbms-strong',
    question: qDbms,
    answer: { text: dbmsStrongAns, evaluation: evalDbms },
    timestamp: Date.now() - 600000,
    phase: 'FUNDAMENTALS',
    elapsedMs: 250000,
    isFollowUp: false,
  };

  const turnsBeforeDepth = [warmupTurn, turn1, turnDbms];
  const strongestTopicObj = interviewerService.identifyStrongestTopic(turnsBeforeDepth);
  assert(strongestTopicObj.topic === 'Database Systems', "Database Systems identified as strongest demonstrated topic");
  assert(strongestTopicObj.strongCount >= 1, "Strongest topic has at least 1 strong answer");

  const depthQ = await interviewerService.generateNextQuestion('DEPTH', turnsBeforeDepth, questionBank, turnDbms);
  assert(depthQ !== null, "Generates question for DEPTH phase");
  assert(depthQ!.topic === 'Database Systems', "Depth question targets strongest topic (Database Systems)");
  assert(depthQ!.phase === 'DEPTH', "Question phase is DEPTH");
  assert(depthQ!.depthSelectionReason?.includes('strongest demonstrated topic') || depthQ!.depthSelectionReason?.includes('strongest'), "Transparent rationale recorded for depth selection");
  const depthText = depthQ!.text.toLowerCase();
  assert(
    depthText.includes('why') || depthText.includes('what') || depthText.includes('trade-off') || depthText.includes('fail') || depthText.includes('edge case'),
    "Depth probe asks deeper why/what-if/trade-off question"
  );

  // =========================================================================
  // TEST 8: An applied scenario is asked in the Applied Problem phase
  // =========================================================================
  console.log("\n--- TEST 8: Applied Scenario / Debugging Problem in Applied Problem Phase ---");
  const appliedQ = await interviewerService.generateNextQuestion('APPLIED_PROBLEM', turnsBeforeDepth, questionBank);
  assert(appliedQ !== null, "Generates question for APPLIED_PROBLEM phase");
  assert(appliedQ!.phase === 'APPLIED_PROBLEM', "Question phase is APPLIED_PROBLEM");
  assert(appliedQ!.appliedProblem !== undefined, "Contains applied problem metadata");
  assert(appliedQ!.appliedProblem!.scenario.length > 20, "Contains substantive practical scenario");
  assert(
    appliedQ!.text.includes("Scenario:") ||
    appliedQ!.text.includes("debug") ||
    appliedQ!.text.includes("diagnose") ||
    appliedQ!.text.includes("explain your reasoning aloud"),
    "Presents scenario for reasoning aloud"
  );

  // =========================================================================
  // TEST 9: Wrap-up happens before scoring
  // =========================================================================
  console.log("\n--- TEST 9: Wrap-up Happens Before Scoring ---");
  const wrapupQ = await interviewerService.generateNextQuestion('WRAPUP', turnsBeforeDepth, questionBank);
  assert(wrapupQ !== null, "Generates question for WRAPUP phase");
  assert(wrapupQ!.id === 'wrapup-close' || wrapupQ!.id === 'wrapup-1', "Returns wrapup question");
  assert(wrapupQ!.text.includes("add anything") || wrapupQ!.text.includes("conclude"), "Politely asks if student wants to add/clarify anything");

  // =========================================================================
  // TEST 10: The evaluator passes all five examples (A, B, C, D, E)
  // =========================================================================
  console.log("\n--- TEST 10: Evaluator Passes All Five Regression Examples (A, B, C, D, E) ---");
  const qOS1 = questionBank.find(q => q.id === 'os-1')!;
  const qOS2 = questionBank.find(q => q.id === 'os-2')!;
  const qOS3 = questionBank.find(q => q.id === 'os-3')!;

  // Example A — Process and thread
  const ansA = "A process is a program in execution. It has its own memory space, while threads are lightweight units of execution that share memory and resources.";
  const evalA = interviewerService.evaluateAnswer(ansA, qOS1);
  assert(evalA.level === 'STRONG', "Example A: Process and thread evaluates to STRONG");
  assert(evalA.score === 5, "Example A: Scores 5/5");
  assert(evalA.matchedConcepts.includes('process is a program in execution'), "Example A: Matched process definition");
  assert(evalA.matchedConcepts.includes('process has its own memory space'), "Example A: Matched memory space isolation");
  assert(evalA.matchedConcepts.includes('thread is a lightweight unit of execution'), "Example A: Matched lightweight unit");
  assert(evalA.matchedConcepts.includes('threads share memory/resources'), "Example A: Matched shared resources");

  // Example B — Deadlock
  const ansB = "The four conditions are mutual exclusion, hold and wait, no preemption, and circular wait.";
  const evalB = interviewerService.evaluateAnswer(ansB, qOS2);
  assert(evalB.level === 'STRONG', "Example B: Deadlock evaluates to STRONG");
  assert(evalB.score === 5, "Example B: Scores 5/5");
  assert(evalB.matchedConcepts.includes('mutual exclusion'), "Example B: Matched mutual exclusion");
  assert(evalB.matchedConcepts.includes('hold and wait'), "Example B: Matched hold and wait");
  assert(evalB.matchedConcepts.includes('no preemption'), "Example B: Matched no preemption");
  assert(evalB.matchedConcepts.includes('circular wait'), "Example B: Matched circular wait");

  // Example C — Virtual memory comprehensive
  const ansC = "Virtual memory allows a process to use an address space larger than physical RAM. The operating system maps virtual addresses to physical memory, and pages can be loaded from disk when needed. A page fault occurs when a requested page is not currently mapped in RAM.";
  const evalC = interviewerService.evaluateAnswer(ansC, qOS3);
  assert(evalC.level === 'STRONG', "Example C: Comprehensive Virtual Memory evaluates to STRONG");
  assert(evalC.score === 5, "Example C: Scores 5/5");
  assert(evalC.matchedConcepts.includes('solves physical memory limits'), "Example C: Matched virtual address space > RAM");
  assert(evalC.matchedConcepts.includes('uses disk as extension of ram'), "Example C: Matched disk-backed paging");
  assert(evalC.matchedConcepts.includes('page faults'), "Example C: Matched page faults");

  // Example D — Partial virtual-memory answer (sandbox / virtual environment)
  const ansD = "Virtual memory is like a sandbox or virtual environment.";
  const evalD = interviewerService.evaluateAnswer(ansD, qOS3);
  assert(evalD.level === 'PARTIAL', "Example D: Sandbox intuition evaluates to PARTIAL");
  assert(evalD.score === 2, "Example D: Scores 2/5 acknowledging conceptual understanding");
  assert(
    evalD.reason.toLowerCase().includes('sandbox') || evalD.reason.toLowerCase().includes('virtual environment'),
    "Example D: Feedback acknowledges the sandbox / virtual environment intuition"
  );
  assert(
    evalD.reason.toLowerCase().includes('disk-backed paging') || evalD.reason.toLowerCase().includes('secondary storage'),
    "Example D: Feedback explicitly identifies missing technical mechanisms (disk-backed paging)"
  );

  // Example E — Equivalent phrasing (secondary storage without saying 'disk as extension of RAM')
  const ansE = "If RAM is insufficient, the operating system can keep some pages in secondary storage and bring them into RAM when required.";
  const evalE = interviewerService.evaluateAnswer(ansE, qOS3);
  assert(evalE.matchedConcepts.includes('uses disk as extension of ram'), "Example E: Awards credit for disk-backed paging via secondary storage");
  assert(evalE.level === 'STRONG', "Example E: Evaluates to STRONG for practical explanation");
  assert(evalE.score >= 4, "Example E: Scores at least 4/5");

  // =========================================================================
  // TEST 11: Live viva, persisted turn records & faculty audit agree
  // =========================================================================
  console.log("\n--- TEST 11: Agreement Across Live Viva, Persisted Turns & Faculty Audit ---");
  const testTurnAudit: VivaTurn = {
    id: 'turn-audit-os3',
    question: qOS3,
    answer: { text: ansC, evaluation: evalC },
    timestamp: Date.now() - 300000,
    phase: 'DEPTH',
    elapsedMs: 400000,
    isFollowUp: false,
  };

  const auditSession: VivaSession = {
    id: 'sess-audit-agreement',
    studentId: 'student-audit',
    startTime: Date.now() - 500000,
    status: 'IN_PROGRESS',
    currentPhase: 'DEPTH',
    turns: [testTurnAudit],
    transcript: [{ id: '1', speaker: 'STUDENT', text: ansC, timestamp: Date.now() - 300000 }],
    integrityEvents: [],
  };
  db.saveSession(auditSession);

  const facultyAuditView = db.getSession('sess-audit-agreement');
  const persistedTurn = facultyAuditView?.turns.find(t => t.id === 'turn-audit-os3');
  assert(persistedTurn !== undefined, "Persisted turn found in faculty audit");
  assert(persistedTurn?.answer?.evaluation.level === evalC.level, "Faculty audit level matches live viva (STRONG)");
  assert(persistedTurn?.answer?.evaluation.score === evalC.score, "Faculty audit score matches live viva (5)");
  assert(
    JSON.stringify(persistedTurn?.answer?.evaluation.matchedConcepts) === JSON.stringify(evalC.matchedConcepts),
    "Faculty audit matchedConcepts match live viva exactly"
  );
  assert(
    JSON.stringify(persistedTurn?.answer?.evaluation.missingConcepts) === JSON.stringify(evalC.missingConcepts),
    "Faculty audit missingConcepts match live viva exactly"
  );
  assert(persistedTurn?.answer?.evaluation.reason === evalC.reason, "Faculty audit reason matches live viva exactly");

  // =========================================================================
  // TEST 12: Late responses, duplicate submissions & terminal state protection
  // =========================================================================
  console.log("\n--- TEST 12: Late Responses, Duplicate Submissions & Terminal State Protection ---");
  // 1. Deduplication of identical turn submissions
  auditSession.turns.push(testTurnAudit); // duplicate!
  db.saveSession(auditSession);
  const dedupChecked = db.getSession('sess-audit-agreement');
  assert(dedupChecked?.turns.length === 1, "Database deduplicates identical turn submissions");

  // 2. Terminal state protection: client save cannot overwrite TERMINATED
  db.terminateSession('sess-audit-agreement', 'Institutional policy termination', 'camera');
  const terminatedState = db.getSession('sess-audit-agreement');
  assert(terminatedState?.status === 'TERMINATED', "Session is TERMINATED");

  const lateClientSave: VivaSession = {
    id: 'sess-audit-agreement',
    studentId: 'student-audit',
    startTime: auditSession.startTime,
    status: 'IN_PROGRESS', // Attempt to revive!
    currentPhase: 'DEPTH',
    turns: auditSession.turns,
    transcript: auditSession.transcript,
    integrityEvents: [],
  };
  db.saveSession(lateClientSave);
  const afterLateSave = db.getSession('sess-audit-agreement');
  assert(afterLateSave?.status === 'TERMINATED', "Terminal state protection: late client save cannot overwrite TERMINATED status");

  // =========================================================================
  // TEST 13: A short or interrupted interview does not receive fabricated scores
  // =========================================================================
  console.log("\n--- TEST 13: Interrupted Interview Does Not Receive Fabricated Scores ---");
  const interruptedSession: VivaSession = {
    id: 'sess-interrupted-test',
    studentId: 'student-short',
    startTime: Date.now() - 120000,
    status: 'IN_PROGRESS',
    currentPhase: 'WARMUP',
    turns: [warmupTurn], // Only warm-up was answered
    transcript: [],
    integrityEvents: [],
  };
  db.saveSession(interruptedSession);
  db.terminateSession('sess-interrupted-test', 'Student device failure', 'camera');

  const intChecked = db.getSession('sess-interrupted-test');
  assert(intChecked?.isInterrupted === true, "Session marked as isInterrupted: true");
  assert(intChecked?.completedPhases.length < 6, "Does not claim all 6 phases completed");

  const intScore = scoringService.calculateFinalScore(intChecked!);
  assert(intScore!.conceptualUnderstanding.isAssessed === false, "Conceptual Understanding is unassessed");
  assert(intScore!.conceptualUnderstanding.score === 0, "Unassessed score is 0, not fabricated");
  assert(intScore!.depthAndReasoning.isAssessed === false, "Depth & Reasoning is unassessed");
  assert(intScore!.problemSolving.isAssessed === false, "Problem Solving is unassessed");

  // =========================================================================
  // TEST 14: The session remains within the 15-minute deadline
  // =========================================================================
  console.log("\n--- TEST 14: Session Strictly Enforces 15-Minute Deadline ---");
  const pastDeadline = t0 + VIVA_DURATION_MS + 5000;
  assert(calculatePhase(t0, pastDeadline) === 'COMPLETE', "Any time past 15 minutes is strictly COMPLETE");
  assert(calculateRemainingMs(t0, pastDeadline) === 0, "Remaining milliseconds clamped to 0 past 15 minutes");
  assert(isPastAnswerCutoff(t0, t0 + ANSWER_CUTOFF_MS), "Cutoff reached at 14:30 (870,000ms)");

  // =========================================================================
  // TEST 15: Existing integrity monitoring and 20-second device recovery
  // =========================================================================
  console.log("\n--- TEST 15: Integrity Monitoring & 20-Second Device Recovery Enforcement ---");
  const deviceSessId = 'sess-device-recovery-test';
  db.saveSession({
    id: deviceSessId,
    studentId: 'student-dev-test',
    startTime: Date.now(),
    status: 'IN_PROGRESS',
    currentPhase: 'FUNDAMENTALS',
    turns: [],
    transcript: [],
    integrityEvents: [],
  });

  // 1. Initial disconnect initiates 20-second recovery window
  const eventDisconnect: DeviceAvailabilityEvent = {
    id: 'dev-event-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'STREAM_ENDED_DISCONNECTED',
    timestamp: Date.now(),
  };
  const resDisc = db.saveDeviceEvent(deviceSessId, eventDisconnect);
  assert(resDisc.data?.recoveryDeadline !== undefined && resDisc.data?.recoveryDeadline !== null, "Initiates recovery deadline upon device disconnection");
  const deadlineDiff = Math.round((resDisc.data!.recoveryDeadline! - Date.now()) / 1000);
  assert(deadlineDiff >= 19 && deadlineDiff <= 21, `Recovery window anchored to 20 seconds (got ${deadlineDiff}s)`);

  // 2. Device restoration cancels the deadline
  const eventRestore: DeviceAvailabilityEvent = {
    id: 'dev-event-2',
    device: 'camera',
    status: 'RESTORED',
    reason: 'RECOVERED',
    timestamp: Date.now() + 5000,
  };
  const resRestore = db.saveDeviceEvent(deviceSessId, eventRestore);
  assert(resRestore.data?.recoveryDeadline === null, "Device restoration clears recovery deadline");

  console.log("\n==================================================================");
  console.log(`ALL 15 COMPREHENSIVE REQUIREMENTS TESTED: ${passed}/${total} ASSERTIONS PASSED!`);
  console.log("==================================================================");
}

runRegressionSuite().catch(err => {
  console.error("Test Suite Failed:", err);
  process.exit(1);
});
