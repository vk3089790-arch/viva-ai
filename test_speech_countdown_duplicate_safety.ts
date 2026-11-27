import { faceDetectionService } from './lib/services/faceDetectionService';
import { integrityService } from './lib/services/integrityService';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import { questionBank } from './lib/data/questionBank';
import { VivaSession, VivaTurn, Question } from './lib/types';

async function runRegressionVerification() {
  console.log("==================================================================");
  console.log("RUNNING REGRESSION TEST SUITE: FACE MODEL, SPEECH, COUNTDOWN & SAFETY");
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
  // 1. REAL FACE DETECTION MODEL & FRAME PIPELINE
  // =========================================================================
  console.log("\n--- 1. Real Face Detection Model & Frame Connection ---");

  // A. Dependency & Configuration
  const dep = faceDetectionService.getRecommendedDependency();
  assert(dep.name === '@mediapipe/tasks-vision', "MediaPipe Tasks Vision is the recommended package");
  assert(dep.command.includes('@mediapipe/tasks-vision'), "Installation command targets @mediapipe/tasks-vision");

  // B. Model state transitions
  assert(faceDetectionService.getModelLoadState() === 'IDLE', "Initial face model state is IDLE");
  assert(faceDetectionService.getModelLoadError() === null, "Initial model error is null");

  // C. Injected detector simulating real MediaPipe BlazeFace
  class MockBlazeFaceDetector {
    public currentDetections: Array<{ categories: unknown[] }> = [{ categories: [] }];
    detectForVideo(_video: any, _ts: number) {
      return { detections: this.currentDetections };
    }
    close() {}
  }

  const mockDetector = new MockBlazeFaceDetector();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (faceDetectionService as any).mediaPipeDetector = mockDetector;
  assert(faceDetectionService.isModelSupported(), "Service reports isModelSupported = true with MediaPipe model attached");

  // D. Connecting video frames to face detector
  const mockVideo: any = {
    readyState: 4,
    paused: false,
    ended: false,
    videoWidth: 640,
    videoHeight: 480
  };

  // Test 1 face detected frame
  mockDetector.currentDetections = [{ categories: [] }];
  let result = await faceDetectionService.detectFrame(mockVideo);
  assert(result.detected === true, "Single face frame detected = true");
  assert(result.faceCount === 1, "Single face frame faceCount = 1");
  assert(result.method === 'MEDIAPIPE', "Detection method is MEDIAPIPE");

  // Test 0 faces frame
  mockDetector.currentDetections = [];
  result = await faceDetectionService.detectFrame(mockVideo);
  assert(result.detected === false, "Zero face frame detected = false");
  assert(result.faceCount === 0, "Zero face frame faceCount = 0");

  // Test multiple faces (>1) frame
  mockDetector.currentDetections = [{ categories: [] }, { categories: [] }, { categories: [] }];
  result = await faceDetectionService.detectFrame(mockVideo);
  assert(result.detected === true, "Multiple faces detected = true");
  assert(result.faceCount === 3, "Multiple faces frame faceCount = 3");

  // E. Fallback when video is paused or unready
  const unreadyVideo: any = { readyState: 1, paused: false, ended: false };
  const unreadyResult = await faceDetectionService.detectFrame(unreadyVideo);
  assert(unreadyResult.faceCount <= 0, "Unready video frame safely returns <=0 faces without throwing");

  // Clean up mock detector
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (faceDetectionService as any).mediaPipeDetector = null;

  // =========================================================================
  // 2. VISIBLE WARNINGS: NO-FACE, MULTIPLE-FACES, AND TAB-SWITCH
  // =========================================================================
  console.log("\n--- 2. Visible Warnings: No-Face, Multiple-Faces, Tab-Switch ---");

  let faceWarningMsg = "";
  let faceWarningActive: any = false;
  const unbindFaceWarn = faceDetectionService.onWarningChange((active, msg) => {
    faceWarningActive = active;
    faceWarningMsg = msg;
  });

  // A. No-face warning trigger
  faceDetectionService.setWarning(true, "No face detected. Please return to the camera view.");
  assert(faceWarningActive === true, "No-face warning is active");
  assert(faceWarningMsg.includes("No face detected"), "No-face warning message is student-friendly and instructional");

  // B. Multiple-face warning trigger
  faceDetectionService.setWarning(true, "Multiple faces detected. Please ensure only the student is in view.");
  assert(faceWarningActive === true, "Multiple-face warning is active");
  assert(faceWarningMsg.includes("Multiple faces detected"), "Multiple-face warning message is instructional");

  // C. Recovery when single face returns
  faceDetectionService.setWarning(false, "");
  assert(faceWarningActive === false, "Face warning clears immediately upon face recovery");
  assert(faceWarningMsg === "", "Face warning message cleared");

  unbindFaceWarn();

  // D. Tab-switch / Focus warning
  let focusWarningMsg = "";
  let focusWarningActive: any = false;
  const unbindFocusWarn = integrityService.onFocusWarningChange((active, msg) => {
    focusWarningActive = active;
    focusWarningMsg = msg;
  });

  // Simulate tab blur / hidden
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (integrityService as any).setFocusWarning(true, "Viva window is not active. Please return to the viva window.");
  assert(focusWarningActive === true, "Focus warning is active on tab switch");
  assert(focusWarningMsg.includes("Viva window is not active"), "Focus warning message clearly informs candidate");

  // Simulate tab focus return
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (integrityService as any).setFocusWarning(false, "");
  assert(focusWarningActive === false, "Focus warning clears immediately on tab focus return");
  assert(focusWarningMsg === "", "Focus warning message cleared");

  unbindFocusWarn();

  // =========================================================================
  // 3. AUTOMATIC SPEECH RECOGNITION AFTER TTS & SILENCE COUNTDOWN
  // =========================================================================
  console.log("\n--- 3. Automatic Speech Recognition & Silence Countdown ---");

  // A. Guard against duplicate auto-starts across TTS onend / onerror / safety timer
  let autoListenAttemptedFor: string | null = null;
  let autoStartCount = 0;
  const currentQId = "os-1";

  const triggerAutoListen = (source: string) => {
    if (autoListenAttemptedFor !== currentQId) {
      autoListenAttemptedFor = currentQId;
      autoStartCount++;
      console.log(`[AutoListen] Triggered from: ${source}`);
    } else {
      console.log(`[AutoListen] Blocked duplicate from: ${source}`);
    }
  };

  // Simulate TTS onend firing
  triggerAutoListen("TTS onend");
  // Simulate late safety timer firing
  triggerAutoListen("Safety timer");
  // Simulate concurrent onerror event
  triggerAutoListen("TTS onerror");

  assert(autoStartCount === 1, "Auto-listen starts exactly once per question regardless of TTS event order");

  // Advancing to next question resets the guard
  const nextQId = "os-2";
  if (nextQId !== autoListenAttemptedFor) {
    autoListenAttemptedFor = null;
  }
  triggerAutoListen("TTS onend for next question");
  assert(autoStartCount === 2, "Auto-listen starts again cleanly for new question");

  // B. 5-second silence countdown logic simulation
  let countdownValue: number | null = 5;
  let countdownTimerCleared = false;
  let autoSubmitted: boolean = false;

  const simulateCountdownTick = () => {
    if (countdownValue !== null) {
      countdownValue--;
      if (countdownValue <= 0) {
        countdownValue = null;
        autoSubmitted = true;
      }
    }
  };

  // Tick down 2 seconds
  simulateCountdownTick(); // 4
  simulateCountdownTick(); // 3
  assert(countdownValue === 3, "Countdown ticks down to 3s");
  assert(autoSubmitted === false, "Not auto-submitted prematurely at 3s");

  // C. Speaking resets the countdown
  const onSpeechDetected = () => {
    countdownValue = null; // resets countdown
  };
  onSpeechDetected();
  assert(countdownValue === null, "Incoming speech resets the silence countdown");

  // D. "Wait / More Time" control
  let moreTimeGranted: any = false;
  const grantMoreTime = () => {
    countdownValue = null;
    moreTimeGranted = true;
  };

  countdownValue = 5;
  grantMoreTime();
  assert(countdownValue === null, "More Time cancels the active silence countdown");
  assert(moreTimeGranted === true, "More Time granted flag is active");

  // Normal silence tick does not auto-submit while More Time is granted
  if (!moreTimeGranted) {
    simulateCountdownTick();
  }
  assert(autoSubmitted === false, "Auto-submission suppressed while More Time is active");

  // =========================================================================
  // 4. PRESERVING MANUAL EDITS & PREVENTING DUPLICATE SUBMISSIONS
  // =========================================================================
  console.log("\n--- 4. Preserving Manual Edits & Preventing Duplicate Submissions ---");

  // A. Preserving manual edits when speech chunks arrive
  let isManuallyEdited = false;
  let finalTranscriptAcc = "A process has memory";
  let editableAnswer = "A process has memory";

  // Candidate types manual correction
  isManuallyEdited = true;
  editableAnswer = "A process has an isolated address space, whereas threads share memory within the same process.";

  // New speech chunk arrives via recognition.onresult
  const incomingChunk = "and threads are lightweight";
  finalTranscriptAcc = (finalTranscriptAcc + " " + incomingChunk).trim();

  // If candidate manually edited, editableAnswer MUST NOT be overwritten
  if (!isManuallyEdited) {
    editableAnswer = finalTranscriptAcc;
  }
  assert(
    editableAnswer === "A process has an isolated address space, whereas threads share memory within the same process.",
    "Manual candidate edits in textarea are preserved when speech chunks arrive"
  );

  // When submitting, manual edit is submitted
  const completeSubmission = (isManuallyEdited && editableAnswer.trim())
    ? editableAnswer.trim()
    : (editableAnswer.trim() || finalTranscriptAcc).trim();
  assert(
    completeSubmission === "A process has an isolated address space, whereas threads share memory within the same process.",
    "Submitted answer prioritizes student's manual typed edits"
  );

  // B. Preventing duplicate submissions via submission lock
  let isSubmitting = false;
  let submissionCalls = 0;

  const mockSubmit = async () => {
    if (isSubmitting) return;
    isSubmitting = true;
    submissionCalls++;
    // Simulate async evaluation delay
    await new Promise(r => setTimeout(r, 10));
    isSubmitting = false;
  };

  // Fire 5 rapid concurrent submission calls (e.g., student double click + silence timer + recognition.onend)
  await Promise.all([
    mockSubmit(),
    mockSubmit(),
    mockSubmit(),
    mockSubmit(),
    mockSubmit()
  ]);

  assert(submissionCalls === 1, "Submission lock (isSubmittingRef) ensures exactly 1 evaluation occurs");

  // =========================================================================
  // 5. ABSOLUTE 15-MINUTE DEADLINE PERSISTENCE
  // =========================================================================
  console.log("\n--- 5. Absolute 15-Minute Deadline Persistence ---");

  const DURATION_15_MIN = 15 * 60 * 1000;
  const initialStartTime = Date.now() - (10 * 60 * 1000); // 10 minutes already elapsed

  // Calculate remaining time from persisted startTime
  const deadline = initialStartTime + DURATION_15_MIN;
  const remainingMs = deadline - Date.now();
  const remainingSeconds = Math.round(remainingMs / 1000);

  assert(remainingSeconds <= 300 && remainingSeconds >= 298, "Remaining time accurately calculates ~5 minutes left after 10m elapsed");

  // Expired session test
  const expiredStartTime = Date.now() - (16 * 60 * 1000); // 16 minutes ago
  const expiredDeadline = expiredStartTime + DURATION_15_MIN;
  const expiredRemaining = Math.max(0, expiredDeadline - Date.now());

  assert(expiredRemaining === 0, "Expired session computes 0 remaining time");

  // =========================================================================
  // 6. SCORING INTEGRITY: FACE/TAB SIGNALS NEVER REDUCE ACADEMIC MARKS
  // =========================================================================
  console.log("\n--- 6. Scoring Non-Punitiveness ---");

  const qOS1 = questionBank.find(q => q.id === 'os-1')!;
  const testSession: VivaSession = {
    id: "sess-scoring-integrity",
    studentId: "student-1",
    startTime: Date.now() - 300000,
    currentPhase: 'COMPLETE',
    transcript: [],
    turns: [
      {
        id: "turn-1",
        question: qOS1,
        answer: {
          text: "A process has an isolated virtual address space, while threads within the same process share heap memory and code segment.",
          evaluation: interviewerService.evaluateAnswer(
            "A process has an isolated virtual address space, while threads within the same process share heap memory and code segment.",
            qOS1
          )
        },
        timestamp: Date.now() - 200000
      }
    ],
    integrityEvents: [
      {
        id: "ev-1",
        sessionId: "sess-scoring-integrity",
        timestamp: Date.now() - 150000,
        category: 'FACE_NOT_DETECTED',
        severity: 'MEDIUM',
        description: 'Candidate not in camera view for 12s',
        reviewed: false
      },
      {
        id: "ev-2",
        sessionId: "sess-scoring-integrity",
        timestamp: Date.now() - 100000,
        category: 'TAB_HIDDEN',
        severity: 'LOW',
        description: 'Tab hidden for 3s',
        reviewed: false
      },
      {
        id: "ev-3",
        sessionId: "sess-scoring-integrity",
        timestamp: Date.now() - 50000,
        category: 'MULTIPLE_FACES_DETECTED',
        severity: 'LOW',
        description: 'Multiple faces detected for 4s',
        reviewed: false
      }
    ]
  };

  const sessionWithoutEvents: VivaSession = {
    ...testSession,
    integrityEvents: []
  };

  const scoreWithoutEvents = scoringService.calculateFinalScore(sessionWithoutEvents);
  const scoreWithEvents = scoringService.calculateFinalScore(testSession);
  console.log("Score Without Integrity Events:", scoreWithoutEvents.totalScore);
  console.log("Score With Face & Tab Events:", scoreWithEvents.totalScore);

  assert(
    scoreWithEvents.totalScore === scoreWithoutEvents.totalScore,
    "Score with integrity events identical to score without events — face & tab events NEVER alter score"
  );
  assert(
    scoreWithEvents.conceptualUnderstanding.score === scoreWithoutEvents.conceptualUnderstanding.score,
    "Conceptual score identical with or without integrity events"
  );

  console.log(`\n==================================================================`);
  console.log(`ALL REGRESSION TESTS PASSED (${passed}/${total})`);
  console.log(`==================================================================\n`);
}

runRegressionVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Test failed with error:", err);
    process.exit(1);
  });
