import { vivaStorage } from './lib/services/sessionStorage';
import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import { Question, VivaSession, VivaTurn, TranscriptSegment } from './lib/types';

async function runInterviewResumeTests() {
  console.log("==================================================================");
  console.log("RUNNING VIVAAI VERIFICATION SUITE: INTERVIEW RESUME AFTER REFRESH");
  console.log("==================================================================");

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

  const VIVA_DURATION_MS = 15 * 60 * 1000;
  const studentId = "student-refresh-test";

  // Clean storage before test
  await vivaStorage.clearAllSessions();

  // =========================================================================
  // TEST 1: Refresh during an active question (before student submission)
  // =========================================================================
  console.log("\n--- 1. Refresh During Active Question (Before Submission) ---");
  const q1 = questionBank.find(q => q.id === 'os-1') || questionBank[0];
  const session1Id = "session-active-q1-" + Date.now();
  const session1StartTime = Date.now() - 30000; // 30s ago

  const session1: VivaSession = {
    id: session1Id,
    studentId,
    startTime: session1StartTime,
    currentPhase: 'WARMUP',
    transcript: [
      {
        id: "trans-q1",
        speaker: 'AI',
        text: q1.text,
        timestamp: session1StartTime
      }
    ],
    turns: [],
    integrityEvents: [],
    activeQuestion: q1
  };

  await vivaStorage.saveSession(session1);

  // Simulate browser refresh: reload active session from storage
  const restored1 = await vivaStorage.getActiveSession(studentId);
  assert(restored1 !== null, "Active session is found on reload during active question");
  assert(restored1?.id === session1Id, "Restored session ID matches original session ID");
  assert(restored1?.currentPhase === 'WARMUP', "Restored phase matches 'WARMUP'");
  assert(restored1?.turns.length === 0, "No turns submitted yet (turns array length 0)");
  assert(restored1?.activeQuestion?.id === q1.id, "Active question os-1 survived refresh");
  assert(restored1?.activeQuestion?.text === q1.text, "Active question text survived refresh");
  assert(restored1?.transcript.length === 1, "Transcript preserved exactly 1 segment");
  assert(restored1?.transcript[0].text === q1.text, "Transcript preserved AI question text");

  // Simulate student submitting answer after refresh
  const ansText1 = "A process is an executing program with isolated memory space, whereas a thread is a lightweight unit of execution that shares memory.";
  const eval1 = interviewerService.evaluateAnswer(ansText1, restored1!.activeQuestion!);
  const turn1: VivaTurn = {
    id: "turn-1-" + Date.now(),
    question: JSON.parse(JSON.stringify(restored1!.activeQuestion!)),
    answer: {
      text: ansText1,
      evaluation: eval1
    },
    timestamp: Date.now()
  };

  const updatedSession1: VivaSession = {
    ...restored1!,
    turns: [turn1],
    transcript: [
      ...restored1!.transcript,
      {
        id: "trans-ans1",
        speaker: 'STUDENT',
        text: ansText1,
        timestamp: Date.now(),
        turnId: turn1.id
      }
    ]
  };

  const nextQ1 = await interviewerService.generateNextQuestion('FUNDAMENTALS', updatedSession1.turns, questionBank, turn1);
  assert(nextQ1 !== null, "Next question generated after resumed answer submission");
  updatedSession1.activeQuestion = nextQ1!;
  await vivaStorage.saveSession(updatedSession1);

  const reloadedAfterAnswer = await vivaStorage.getActiveSession(studentId);
  assert(reloadedAfterAnswer?.turns.length === 1, "Turn count is 1 after submission");
  assert(reloadedAfterAnswer?.turns[0].answer?.text === ansText1, "Turn answer text preserved");
  assert(reloadedAfterAnswer?.turns[0].answer?.evaluation?.level === 'STRONG', "Turn evaluation level preserved (STRONG)");
  assert(reloadedAfterAnswer?.activeQuestion?.id === nextQ1?.id, "Active question updated to next question");

  // =========================================================================
  // TEST 2: Refresh after submission (between questions)
  // =========================================================================
  console.log("\n--- 2. Refresh After Submission (Between Questions) ---");
  // Simulate another reload while student is on Question 2
  const restored2 = await vivaStorage.getActiveSession(studentId);
  assert(restored2 !== null, "Active session found on second reload");
  assert(restored2?.id === session1Id, "Same session ID preserved across multiple reloads");
  assert(restored2?.turns.length === 1, "Previous submitted answer turn survived second reload");
  assert(restored2?.turns[0].question.id === q1.id, "Turn 1 question preserved");
  assert(restored2?.turns[0].answer?.evaluation?.score === 5, "Turn 1 score preserved (5/5)");
  assert(restored2?.activeQuestion?.id === nextQ1?.id, "Question 2 remains the active question awaiting answer");

  // Answer Question 2
  const ansText2 = "Virtual memory uses disk storage as an extension of RAM and handles page faults to extend physical memory limits.";
  const eval2 = interviewerService.evaluateAnswer(ansText2, restored2!.activeQuestion!);
  const turn2: VivaTurn = {
    id: "turn-2-" + Date.now(),
    question: JSON.parse(JSON.stringify(restored2!.activeQuestion!)),
    answer: {
      text: ansText2,
      evaluation: eval2
    },
    timestamp: Date.now()
  };

  const updatedSession2: VivaSession = {
    ...restored2!,
    turns: [...restored2!.turns, turn2],
    transcript: [
      ...restored2!.transcript,
      {
        id: "trans-ans2",
        speaker: 'STUDENT',
        text: ansText2,
        timestamp: Date.now(),
        turnId: turn2.id
      }
    ]
  };
  await vivaStorage.saveSession(updatedSession2);

  const reloadedAfterQ2 = await vivaStorage.getActiveSession(studentId);
  assert(reloadedAfterQ2?.turns.length === 2, "Turn count is 2 without duplicates or loss");
  assert(reloadedAfterQ2?.turns[0].id === turn1.id, "Turn 1 preserved in order");
  assert(reloadedAfterQ2?.turns[1].id === turn2.id, "Turn 2 preserved in order");

  // =========================================================================
  // TEST 3: Timer continuation & absolute deadline (cannot reset on reload)
  // =========================================================================
  console.log("\n--- 3. Timer Continuation & Absolute Deadline Anchor ---");
  // Create session started 5 minutes ago (300,000ms ago)
  const elapsedMs = 5 * 60 * 1000;
  const timerSessionStartTime = Date.now() - elapsedMs;
  const timerSession: VivaSession = {
    id: "session-timer-" + Date.now(),
    studentId: "student-timer-test",
    startTime: timerSessionStartTime,
    currentPhase: 'DEPTH',
    transcript: [],
    turns: [],
    integrityEvents: [],
  };
  await vivaStorage.saveSession(timerSession);

  // Reload session
  const timerRestored = await vivaStorage.getActiveSession("student-timer-test");
  assert(timerRestored !== null, "Timer session retrieved");
  assert(timerRestored?.startTime === timerSessionStartTime, "Persisted startTime is unchanged");

  // Compute remaining time from absolute deadline: (startTime + 15m) - Date.now()
  const deadline = timerRestored!.startTime + VIVA_DURATION_MS;
  const remainingCalculated = Math.max(0, deadline - Date.now());

  // Expected remaining time is ~10 minutes (between 9m50s and 10m)
  const expectedRemainingMs = 10 * 60 * 1000;
  const diffFromExpected = Math.abs(remainingCalculated - expectedRemainingMs);
  assert(diffFromExpected < 2000, `Time remaining is ~10m (${Math.round(remainingCalculated / 1000)}s), NOT reset to 15m (900s)`);
  assert(remainingCalculated < VIVA_DURATION_MS - 250000, "Timer strictly prevented from resetting to 15:00 after reload");

  // =========================================================================
  // TEST 4: Expired sessions cannot be resumed as active
  // =========================================================================
  console.log("\n--- 4. Expired Sessions Cannot Be Resumed As Active ---");
  // Session started 20 minutes ago (15m deadline exceeded by 5m)
  const expiredStartTime = Date.now() - (20 * 60 * 1000);
  const expiredSession: VivaSession = {
    id: "session-expired-" + Date.now(),
    studentId: "student-expired-test",
    startTime: expiredStartTime,
    currentPhase: 'APPLIED', // incomplete phase
    transcript: [],
    turns: [turn1],
    integrityEvents: []
  };
  await vivaStorage.saveSession(expiredSession);

  // getActiveSession must detect expiration and NOT return it as active
  const activeForExpired = await vivaStorage.getActiveSession("student-expired-test");
  assert(activeForExpired === null, "Expired session is NOT returned as active session");

  // Verify the expired session was auto-finalized in storage
  const finalizedExpired = await vivaStorage.getSession(expiredSession.id);
  assert(finalizedExpired !== null, "Expired session exists in audit records");
  assert(finalizedExpired?.currentPhase === 'COMPLETE', "Expired session was finalized to 'COMPLETE'");
  assert(finalizedExpired?.endTime !== undefined, "Expired session endTime is recorded");
  assert(finalizedExpired?.endTime === expiredStartTime + VIVA_DURATION_MS, "Expired session endTime equals exact 15-minute deadline");

  // =========================================================================
  // TEST 5: Completed sessions cannot be resumed as active
  // =========================================================================
  console.log("\n--- 5. Completed Sessions Cannot Be Resumed As Active ---");
  const completedSession: VivaSession = {
    id: "session-completed-" + Date.now(),
    studentId: "student-completed-test",
    startTime: Date.now() - (10 * 60 * 1000),
    endTime: Date.now() - (2 * 60 * 1000),
    currentPhase: 'COMPLETE',
    transcript: [],
    turns: [turn1, turn2],
    score: scoringService.calculateFinalScore({
      id: "dummy",
      studentId: "dummy",
      startTime: 0,
      currentPhase: 'COMPLETE',
      transcript: [],
      turns: [turn1, turn2]
    })
  };
  await vivaStorage.saveSession(completedSession);

  const activeForCompleted = await vivaStorage.getActiveSession("student-completed-test");
  assert(activeForCompleted === null, "Completed session is NOT returned by getActiveSession");

  // =========================================================================
  // TEST 6: Deduplication guarantee during reload & resubmission
  // =========================================================================
  console.log("\n--- 6. Deduplication of Turns & Transcript During Storage/Reload ---");
  const dupSessionId = "session-dedup-" + Date.now();
  const dupTurn: VivaTurn = {
    id: "turn-dup-1",
    question: q1,
    answer: { text: "Duplicate test answer", evaluation: eval1 },
    timestamp: Date.now()
  };

  const dupTranscript: TranscriptSegment = {
    id: "trans-dup-1",
    speaker: 'AI',
    text: "Question 1 text",
    timestamp: Date.now()
  };

  // Attempt saving session containing duplicate turns and transcript IDs
  const sessionWithDups: VivaSession = {
    id: dupSessionId,
    studentId: "student-dedup",
    startTime: Date.now() - 5000,
    currentPhase: 'WARMUP',
    transcript: [dupTranscript, dupTranscript, dupTranscript],
    turns: [dupTurn, dupTurn, dupTurn],
    integrityEvents: []
  };

  await vivaStorage.saveSession(sessionWithDups);
  const reloadedDedup = await vivaStorage.getSession(dupSessionId);

  assert(reloadedDedup?.turns.length === 1, "Turns with duplicate IDs automatically deduplicated to 1");
  assert(reloadedDedup?.transcript.length === 1, "Transcript segments with duplicate IDs automatically deduplicated to 1");

  // Calling saveTurn with already existing turn ID does not create duplicates
  const turnSaveRes = await vivaStorage.saveTurn(dupSessionId, dupTurn);
  assert(turnSaveRes.success === true, "saveTurn with existing turn returns success");
  const reloadedAfterSaveTurn = await vivaStorage.getSession(dupSessionId);
  assert(reloadedAfterSaveTurn?.turns.length === 1, "saveTurn did not duplicate existing turn (remains 1)");

  // =========================================================================
  // TEST 7: Corrupted storage resilience
  // =========================================================================
  console.log("\n--- 7. Corrupted Storage Graceful Handling ---");
  // Simulate corrupt localStorage data
  if (typeof window !== 'undefined') {
    window.localStorage.setItem('viva_ai_sessions_v1', "CORRUPTED_JSON_NOT_VALID{{{{");
    const corruptedActive = await vivaStorage.getActiveSession("student-corrupt");
    assert(corruptedActive === null, "Corrupted localStorage gracefully handled, returns null active session without crashing");
    
    // Setting primitive invalid data
    window.localStorage.setItem('viva_ai_sessions_v1', "12345");
    const nonArrayActive = await vivaStorage.getActiveSession("student-corrupt");
    assert(nonArrayActive === null, "Non-array localStorage data gracefully handled, returns null active session without crashing");
  } else {
    // In node/ssr environment, test fallback store behavior
    const allSessions = await vivaStorage.getAllSessions();
    assert(Array.isArray(allSessions), "getAllSessions returns array even with unusual inputs");
  }

  // =========================================================================
  // SUMMARY
  // =========================================================================
  console.log("\n==================================================================");
  console.log(`ALL INTERVIEW RESUME TESTS PASSED (${passed}/${total})`);
  console.log("==================================================================");
}

runInterviewResumeTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Test execution failed:", err);
    process.exit(1);
  });
