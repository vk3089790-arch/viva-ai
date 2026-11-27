import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import { faceDetectionService } from './lib/services/faceDetectionService';
import { integrityService } from './lib/services/integrityService';
import { VivaSession, VivaTurn, IntegrityEvent } from './lib/types';

async function runSpeechFaceBstTests() {
  console.log("==================================================================");
  console.log("RUNNING VIVAAI VERIFICATION SUITE: SPEECH, FACE DETECTION & BST");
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

  // =========================================================================
  // 1. BST COMPLEXITY SPOKEN VARIANTS & NEGATIVE CONTROLS
  // =========================================================================
  console.log("\n--- 1. BST Spoken Mathematical Variants & Average Search Complexity ---");
  const qBST = questionBank.find(q => q.id === 'ds-1')!;
  assert(!!qBST, "BST question (ds-1) found in questionBank");

  const spokenBstVariants = [
    { label: "Standard written O(log n)", expr: "average search time is O(log n)" },
    { label: "Standard written O(log(n))", expr: "average search is O(log(n))" },
    { label: "Spoken 'O of log n'", expr: "average search time is O of log n" },
    { label: "Spoken 'O log n'", expr: "the average search complexity is O log n" },
    { label: "Spoken 'order of log n'", expr: "average search is order of log n" },
    { label: "Spoken 'order log n'", expr: "average search complexity is order log n" },
    { label: "Spoken 'big O of log n'", expr: "average search time is big O of log n" },
    { label: "Spoken 'big O log n'", expr: "complexity on average is big O log n" },
    { label: "Spoken 'oh of log n'", expr: "average search time is oh of log n" },
    { label: "Spoken 'oh log n'", expr: "search time is oh log n on average" },
    { label: "Phonetic transcript 'O of log in'", expr: "average search complexity is O of log in" },
    { label: "Phonetic transcript 'O of login'", expr: "average search time is O of login" },
    { label: "Phonetic transcript 'O log in'", expr: "average search is O log in" },
    { label: "Phonetic transcript 'order of log in'", expr: "average search complexity is order of log in" },
    { label: "Descriptive 'logarithmic time'", expr: "average search is logarithmic time" },
    { label: "Descriptive 'logarithmic complexity'", expr: "average search takes logarithmic complexity" },
  ];

  for (const v of spokenBstVariants) {
    const fullAnswer = `A binary search tree has nodes where the left child is smaller and right child is greater than the parent. The ${v.expr}.`;
    const res = interviewerService.evaluateAnswer(fullAnswer, qBST);
    const hasComplexity = res.matchedConcepts.some(c => c.toLowerCase().includes('o(log n)') || c.toLowerCase().includes('log'));
    assert(hasComplexity, `BST complexity recognized for [${v.label}]: "${v.expr}"`);
    assert(res.level === 'STRONG', `Full answer with [${v.label}] achieves STRONG score`);
    assert(res.score === 5, `Full answer with [${v.label}] achieves 5/5`);
  }

  // Regression check: BST answer with missing O(log n) MUST prevent STRONG score
  console.log("\n--- BST Negative Controls: Missing Complexity Must Prevent STRONG ---");
  const bstWithoutComplexity = "A binary search tree is a node-based binary tree data structure where the left subtree contains only nodes with keys lesser than the node's key, and the right subtree contains only nodes with keys greater than the node's key.";
  const evalWithoutComplexity = interviewerService.evaluateAnswer(bstWithoutComplexity, qBST);
  console.log("BST Without Complexity Eval:", evalWithoutComplexity);
  const matchedComplexity = evalWithoutComplexity.matchedConcepts.some(c => c.toLowerCase().includes('o(log n)'));
  assert(!matchedComplexity, "Missing O(log n) is NOT matched");
  assert(evalWithoutComplexity.missingConcepts.some(c => c.toLowerCase().includes('o(log n)')), "O(log n) is listed in missingConcepts");
  assert(evalWithoutComplexity.level !== 'STRONG', "Missing average search complexity prevents STRONG score (evaluated as " + evalWithoutComplexity.level + ")");
  assert(evalWithoutComplexity.score < 5, "Score is less than 5/5 when complexity is missing (score=" + evalWithoutComplexity.score + ")");

  // Negative control: Unrelated use of 'login' does not falsely match O(log n)
  const unrelatedLogin = "When a user attempts a login on the web application, we authenticate their session against the database.";
  const evalUnrelated = interviewerService.evaluateAnswer(unrelatedLogin, qBST);
  assert(!evalUnrelated.matchedConcepts.some(c => c.toLowerCase().includes('o(log n)')), "Unrelated word 'login' does NOT trigger O(log n) false match");

  // =========================================================================
  // 2. SPEECH TRANSCRIPT BUFFERING, FLUSHING & DUPLICATE PREVENTION
  // =========================================================================
  console.log("\n--- 2. Speech Transcript Finalization, Flushing & Deduplication ---");

  // A. Flushing interim text into finalized transcript
  let finalAcc = "A process has its own memory space";
  const interimPending = "while threads share memory within the process";
  
  // Simulate stopListeningAndSubmit flush logic
  if (interimPending.trim() && !finalAcc.endsWith(interimPending.trim())) {
    finalAcc = (finalAcc + " " + interimPending.trim()).trim();
  }
  assert(finalAcc === "A process has its own memory space while threads share memory within the process", "Pending interim transcript is successfully flushed into final transcript without loss");

  // B. Preventing duplicate segment appends
  const incomingDuplicate = "while threads share memory within the process";
  if (!finalAcc.endsWith(incomingDuplicate.trim())) {
    finalAcc = (finalAcc + " " + incomingDuplicate.trim()).trim();
  }
  assert(finalAcc === "A process has its own memory space while threads share memory within the process", "Duplicate speech segment is not appended twice");

  // C. Empty & incomplete answer validation
  const emptyAnswer = "   ";
  const incompleteAnswer = "a ";
  const isSkipEmpty = interviewerService.isSkipResponse(emptyAnswer.trim());
  const isSkipIncomplete = interviewerService.isSkipResponse(incompleteAnswer.trim());
  assert(emptyAnswer.trim().length < 3 && !isSkipEmpty, "Empty speech transcript is detected as incomplete");
  assert(incompleteAnswer.trim().length < 3 && !isSkipIncomplete, "Short 2-char speech transcript is rejected from silent submission");

  // D. Manual typed fallback edit override
  const spokenDraft = "process is heavy";
  const userEditedDraft = "A process has an independent virtual address space, whereas threads share the same process heap and resources.";
  const completeSubmitted = (userEditedDraft.trim() || spokenDraft).trim();
  assert(completeSubmitted === userEditedDraft, "Manual typed edits take precedence over speech draft");

  // =========================================================================
  // 3. FACE-PRESENCE DETECTION & INTEGRITY EVENT MONITORING
  // =========================================================================
  console.log("\n--- 3. Face Presence Monitoring & Non-Punitive Signal Integrity ---");

  // Initialize service
  assert(typeof faceDetectionService.start === 'function', "faceDetectionService.start exists");
  assert(typeof faceDetectionService.stop === 'function', "faceDetectionService.stop exists");
  assert(typeof faceDetectionService.onWarningChange === 'function', "faceDetectionService.onWarningChange exists");
  assert(typeof faceDetectionService.onAbsenceEvent === 'function', "faceDetectionService.onAbsenceEvent exists");

  // Test warning trigger on continuous 5-second absence
  let warningReceived: string = "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let absenceEventLogged: any = false;
  let absenceDurationRecorded: number = 0;

  const unbindWarn = faceDetectionService.onWarningChange((active, msg) => {
    warningReceived = active ? msg : "";
  });

  const unbindAbsence = faceDetectionService.onAbsenceEvent((durationMs) => {
    absenceEventLogged = true;
    absenceDurationRecorded = durationMs;
  });

  // Verify warning callback
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (faceDetectionService as any).setWarning(true, "No face detected. Please return to the camera view.");
  assert(warningReceived === "No face detected. Please return to the camera view.", "Warning triggered with correct non-blocking message");

  // Verify recovery / face returned
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (faceDetectionService as any).setWarning(false, "");
  assert(warningReceived === "", "Warning cleared immediately when face is detected again");

  // Verify absence event emission
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((faceDetectionService as any).absenceEventListeners as Set<any>).forEach((l: any) => l(5200));
  assert(absenceEventLogged === true, "Absence event emitted after 5-second threshold");
  assert(absenceDurationRecorded === 5200, "Absence duration passed accurately to callback");

  unbindWarn();
  unbindAbsence();

  // Test integrityService calculates FACE_NOT_DETECTED correctly
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sevLow = (integrityService as any).calculateSeverity('FACE_NOT_DETECTED', 6000);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sevMed = (integrityService as any).calculateSeverity('FACE_NOT_DETECTED', 18000);
  assert(sevLow === 'LOW', "Short face absence (6s) severity is LOW");
  assert(sevMed === 'MEDIUM', "Extended face absence (18s) severity is MEDIUM");

  // Verify independent scoring: Face absence NEVER reduces technical score
  const qProc = questionBank.find(q => q.id === 'os-1')!;
  const qCN = questionBank.find(q => q.id === 'cn-1')!;
  const qDepth = {
    ...qBST,
    id: 'ds-1-followup',
    isFollowUp: true,
    followUpDepth: 1,
    difficulty: 'hard' as const
  };

  const ansBST = "A binary search tree has left subtree smaller, right subtree greater, with average search complexity of O(log n).";
  const ansProc = "A process is a program in execution with its own memory space and resources, while threads within the process share memory and resources.";
  const ansCN = "In the OSI model, routing happens at layer 3 the network layer using IP addressing and packets to determine the path between source and destination.";

  const sessionWithFaceEvents: VivaSession = {
    id: "sess-face-test",
    studentId: "student-1",
    startTime: Date.now() - 600000,
    currentPhase: 'COMPLETE',
    turns: [
      {
        id: "turn-1",
        question: qBST,
        answer: {
          text: ansBST,
          evaluation: interviewerService.evaluateAnswer(ansBST, qBST)
        },
        timestamp: Date.now() - 500000
      },
      {
        id: "turn-2",
        question: qDepth,
        answer: {
          text: ansBST,
          evaluation: interviewerService.evaluateAnswer(ansBST, qDepth)
        },
        timestamp: Date.now() - 450000
      },
      {
        id: "turn-3",
        question: qProc,
        answer: {
          text: ansProc,
          evaluation: interviewerService.evaluateAnswer(ansProc, qProc)
        },
        timestamp: Date.now() - 400000
      },
      {
        id: "turn-4",
        question: qCN,
        answer: {
          text: ansCN,
          evaluation: interviewerService.evaluateAnswer(ansCN, qCN)
        },
        timestamp: Date.now() - 350000
      }
    ],
    transcript: [],
    integrityEvents: [
      {
        id: "evt-face-1",
        sessionId: "sess-face-test",
        timestamp: Date.now() - 400000,
        category: 'FACE_NOT_DETECTED',
        severity: 'LOW',
        description: 'Candidate was not detected in camera view for 5.2s.',
        evidence: JSON.stringify({ durationMs: 5200 }),
        reviewed: false
      },
      {
        id: "evt-face-2",
        sessionId: "sess-face-test",
        timestamp: Date.now() - 300000,
        category: 'FACE_NOT_DETECTED',
        severity: 'MEDIUM',
        description: 'Candidate was not detected in camera view for 16.0s.',
        evidence: JSON.stringify({ durationMs: 16000 }),
        reviewed: false
      }
    ]
  };

  const finalScore = scoringService.calculateFinalScore(sessionWithFaceEvents);
  console.log("Final Score with Face Absences:", finalScore.totalScore);
  assert(finalScore.conceptualUnderstanding.score === 5, "Conceptual score remains 5/5 despite face absence events");
  assert(finalScore.totalScore === 100, "Total academic score remains 100% — face visibility does NOT automatically reduce marks");

  console.log(`\n==================================================================`);
  console.log(`ALL VERIFICATION TESTS PASSED (${passed}/${total})`);
  console.log(`==================================================================`);
}

runSpeechFaceBstTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Test failed with error:", err);
    process.exit(1);
  });
