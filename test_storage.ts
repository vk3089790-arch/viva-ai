import { vivaStorage } from './lib/services/sessionStorage';
import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import { VivaSession, VivaTurn } from './lib/types';

async function runStorageAuditTests() {
  console.log("==================================================");
  console.log("RUNNING VIVA STORAGE & AUDIT HISTORY TESTS");
  console.log("==================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, desc: string) {
    total++;
    if (condition) {
      console.log(`✓ PASS: ${desc}`);
      passed++;
    } else {
      console.error(`✗ FAIL: ${desc}`);
      throw new Error(`Assertion failed: ${desc}`);
    }
  }

  // Clear before test
  await vivaStorage.clearAllSessions();

  // -------------------------------------------------------------------------
  // TEST 1: Test saving and reloading a completed session
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 1: Saving & Reloading Completed Session ---");
  const completedId = "sess-completed-001";
  const studentId = "student-alice";
  const startTs = Date.now() - 600000;
  const endTs = Date.now();

  const q1 = questionBank.find(q => q.id === 'os-1')!;
  const a1Text = "A process is a program in execution with its own memory space while a thread is a lightweight unit of execution inside a process and threads share memory.";
  const eval1 = interviewerService.evaluateAnswer(a1Text, q1);

  const turn1: VivaTurn = {
    id: "turn-comp-1",
    question: q1,
    answer: { text: a1Text, evaluation: eval1 },
    timestamp: startTs + 60000
  };

  const initialCompletedSession: VivaSession = {
    id: completedId,
    studentId,
    startTime: startTs,
    endTime: endTs,
    currentPhase: 'COMPLETE',
    transcript: [
      { id: "tr-1", speaker: 'AI', text: q1.text, timestamp: startTs },
      { id: "tr-2", speaker: 'STUDENT', text: a1Text, timestamp: startTs + 60000 }
    ],
    turns: [turn1]
  };

  const score1 = scoringService.calculateFinalScore(initialCompletedSession);
  initialCompletedSession.score = score1;

  const saveRes = await vivaStorage.saveSession(initialCompletedSession);
  assert(saveRes.success === true, "Session saved successfully");

  const reloadedSession = await vivaStorage.getSession(completedId);
  assert(reloadedSession !== null, "Reloaded session is not null");
  assert(reloadedSession?.id === completedId, "Session ID matches");
  assert(reloadedSession?.studentId === studentId, "Student ID matches");
  assert(reloadedSession?.currentPhase === 'COMPLETE', "Phase is COMPLETE");
  assert(reloadedSession?.startTime === startTs, "Start timestamp preserved");
  assert(reloadedSession?.endTime === endTs, "End timestamp preserved");
  assert(reloadedSession?.turns.length === 1, "Turn count is 1");
  assert(reloadedSession?.turns[0].question.id === 'os-1', "Question ID preserved");
  assert(reloadedSession?.turns[0].answer?.text === a1Text, "Student answer preserved verbatim");
  assert(reloadedSession?.turns[0].answer?.evaluation?.level === 'STRONG', "Evaluation level preserved");
  assert(reloadedSession?.turns[0].answer?.evaluation?.score === 5, "Turn score preserved");
  assert(reloadedSession?.turns[0].answer?.evaluation?.relevance === 'RELEVANT', "Relevance preserved");
  assert(reloadedSession?.score?.totalScore === score1.totalScore, "Final total score preserved");

  // -------------------------------------------------------------------------
  // TEST 2: Test an incomplete session & distinguishing from completed
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 2: Incomplete Session Differentiation ---");
  const incompleteId = "sess-incomp-002";
  const studentBob = "student-bob";
  const incompStart = Date.now() - 300000;

  const q2 = questionBank.find(q => q.id === 'dbms-1')!;
  const a2Text = "2nf means no partial dependency and 3nf means no transitive depend.";
  const eval2 = interviewerService.evaluateAnswer(a2Text, q2);

  const turnIncomp: VivaTurn = {
    id: "turn-incomp-1",
    question: q2,
    answer: { text: a2Text, evaluation: eval2 },
    timestamp: incompStart + 60000
  };

  const incompleteSession: VivaSession = {
    id: incompleteId,
    studentId: studentBob,
    startTime: incompStart,
    endTime: undefined,
    currentPhase: 'DEPTH',
    transcript: [{ id: "tr-b1", speaker: 'AI', text: q2.text, timestamp: incompStart }],
    turns: [turnIncomp]
  };

  await vivaStorage.saveSession(incompleteSession);
  const reloadedIncomp = await vivaStorage.getSession(incompleteId);

  assert(reloadedIncomp !== null, "Incomplete session reloaded");
  assert(reloadedIncomp?.currentPhase === 'DEPTH', "Incomplete phase preserved ('DEPTH')");
  assert(reloadedIncomp?.endTime === undefined, "Incomplete endTime is undefined");
  assert(reloadedIncomp?.score === undefined, "Incomplete score is undefined");

  // Distinguish test:
  const isSess1Complete = reloadedSession?.currentPhase === 'COMPLETE' && reloadedSession?.endTime !== undefined;
  const isSess2Complete = reloadedIncomp?.currentPhase === 'COMPLETE' && reloadedIncomp?.endTime !== undefined;
  assert(isSess1Complete === true, "Session 1 is distinguished as COMPLETED");
  assert(isSess2Complete === false, "Session 2 is distinguished as IN_PROGRESS / INCOMPLETE");

  // -------------------------------------------------------------------------
  // TEST 3: Test that the same turn is not saved twice (Deduplication)
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 3: Preventing Duplicate Turn Records ---");
  const sessDedupId = "sess-dedup-003";
  const dedupSession: VivaSession = {
    id: sessDedupId,
    studentId: "student-carol",
    startTime: Date.now(),
    currentPhase: 'FUNDAMENTALS',
    transcript: [],
    turns: []
  };
  await vivaStorage.saveSession(dedupSession);

  const duplicateTurn: VivaTurn = {
    id: "turn-unique-101",
    question: q1,
    answer: { text: "Duplicate test answer", evaluation: eval1 },
    timestamp: Date.now()
  };

  // Add turn first time
  const add1 = await vivaStorage.saveTurn(sessDedupId, duplicateTurn);
  assert(add1.success === true, "First turn save succeeds");

  // Add identical turn second time (simulating React effect running twice)
  const add2 = await vivaStorage.saveTurn(sessDedupId, duplicateTurn);
  assert(add2.success === true, "Second turn save call handled safely");

  // Check turn count in storage
  const reloadedDedup = await vivaStorage.getSession(sessDedupId);
  assert(reloadedDedup?.turns.length === 1, "Turn is recorded exactly ONCE (no duplicates)");
  assert(reloadedDedup?.turns[0].id === "turn-unique-101", "Turn ID preserved");

  // Also test saveSession with an array containing duplicates
  const sessionWithDuplicates: VivaSession = {
    ...reloadedDedup!,
    turns: [duplicateTurn, duplicateTurn, duplicateTurn]
  };
  await vivaStorage.saveSession(sessionWithDuplicates);
  const reloadedArrayDedup = await vivaStorage.getSession(sessDedupId);
  assert(reloadedArrayDedup?.turns.length === 1, "saveSession deduplicates duplicate turn instances in array");

  // -------------------------------------------------------------------------
  // TEST 4: Test that all evaluation evidence survives reload
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 4: Evaluation Evidence Survives Reload ---");
  assert(reloadedSession?.score !== undefined, "Final score object exists");
  const rubricKeys = [
    'conceptualUnderstanding',
    'depthAndReasoning',
    'problemSolving',
    'practicalKnowledge',
    'communication'
  ] as const;

  for (const key of rubricKeys) {
    const rubric = reloadedSession!.score![key];
    assert(typeof rubric.score === 'number', `${key} score is number (${rubric.score})`);
    assert(Array.isArray(rubric.evidence), `${key} evidence is an array`);
    assert(rubric.evidence.length > 0, `${key} has evidence records`);
    const ev = rubric.evidence[0];
    assert(typeof ev.question === 'string' && ev.question.length > 0, `${key} evidence contains question`);
    assert(typeof ev.answer === 'string' && ev.answer.length > 0, `${key} evidence contains answer`);
    assert(typeof ev.reason === 'string' && ev.reason.length > 0, `${key} evidence contains reason`);
    assert(typeof ev.turnNumber === 'number', `${key} evidence contains turnNumber`);
    assert(typeof ev.timestamp === 'number', `${key} evidence contains timestamp`);
  }

  // -------------------------------------------------------------------------
  // TEST 5: GetAllSessions ordering & count
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 5: GetAllSessions Query ---");
  const allSessions = await vivaStorage.getAllSessions();
  assert(allSessions.length === 3, `Expected 3 sessions, found ${allSessions.length}`);
  // Verify descending sort by startTime
  assert(allSessions[0].startTime >= allSessions[1].startTime, "Sessions sorted descending by startTime");

  console.log(`\n==================================================`);
  console.log(`ALL TESTS PASSED! (${passed}/${total} assertions)`);
  console.log(`==================================================\n`);
}

runStorageAuditTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Test execution failed:", err);
    process.exit(1);
  });
