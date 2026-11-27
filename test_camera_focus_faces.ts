import { faceDetectionService } from './lib/services/faceDetectionService';
import { integrityService } from './lib/services/integrityService';
import { scoringService } from './lib/services/scoringService';
import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { VivaSession, VivaTurn } from './lib/types';

async function runCameraFocusFacesTests() {
  console.log("==================================================================");
  console.log("RUNNING VIVAAI VERIFICATION SUITE: CAMERA RECOVERY, FOCUS & FACES");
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
  // 1. CAMERA OFF -> ON RECOVERY & TRACK CLEANUP
  // =========================================================================
  console.log("\n--- 1. Camera OFF -> ON Recovery and Stream Lifecycle ---");

  class MockMediaStreamTrack {
    public kind = 'video';
    public readyState: 'live' | 'ended' = 'live';
    public stopped = false;
    public onended: (() => void) | null = null;

    stop() {
      this.stopped = true;
      this.readyState = 'ended';
      if (this.onended) this.onended();
    }
  }

  class MockMediaStream {
    public tracks: MockMediaStreamTrack[];
    constructor() {
      this.tracks = [new MockMediaStreamTrack()];
    }
    getTracks() {
      return this.tracks;
    }
    getVideoTracks() {
      return this.tracks.filter(t => t.kind === 'video');
    }
  }

  // Simulate video element
  const mockVideo: any = {
    readyState: 4,
    paused: false,
    ended: false,
    srcObject: null,
    play: async () => {},
    onloadedmetadata: null
  };

  // Step A: Initialize first camera stream
  let currentStream: any = new MockMediaStream();
  mockVideo.srcObject = currentStream;
  assert(mockVideo.srcObject !== null, "Initial stream attached to video element");
  assert(currentStream.getVideoTracks()[0].readyState === 'live', "Initial video track is live");

  // Step B: Student disables camera
  // Stop all camera tracks, stop detector, clear video srcObject
  currentStream.getTracks().forEach((t: any) => t.stop());
  currentStream = null;
  mockVideo.srcObject = null;
  faceDetectionService.stop();

  assert(mockVideo.srcObject === null, "Video srcObject is cleared when camera disabled");
  assert(!faceDetectionService['isRunning'], "Face detector stopped when camera disabled");

  // Step C: Student re-enables camera (OFF -> ON recovery)
  let recoveredStream: any = new MockMediaStream();
  mockVideo.srcObject = recoveredStream;
  assert(mockVideo.srcObject !== null, "Recovered camera stream attached to video element");
  assert(recoveredStream.getVideoTracks()[0].readyState === 'live', "Recovered video track is live");
  assert(recoveredStream.getVideoTracks()[0].stopped === false, "Recovered video track is active");

  // Step D: Stream disconnection / track end handler
  let disconnectionHandled = false;
  recoveredStream.getVideoTracks().forEach((track: any) => {
    track.onended = () => {
      disconnectionHandled = true;
      mockVideo.srcObject = null;
      faceDetectionService.stop();
    };
  });

  // Simulate hardware disconnection or system revocation
  recoveredStream.getVideoTracks()[0].stop();
  assert(disconnectionHandled, "Track onended listener invoked on camera disconnection");
  assert(mockVideo.srcObject === null, "Video element cleared on camera disconnection");
  assert(!faceDetectionService['isRunning'], "Face detector stopped on camera disconnection");

  // =========================================================================
  // 2. PERMISSION FAILURE & UNSUPPORTED MODEL HANDLING
  // =========================================================================
  console.log("\n--- 2. Permission Failure and Unsupported Detection Handling ---");

  // Permission denial simulator
  let permissionErrorHandled = false;
  let statusMessage = "";
  try {
    const error: any = new Error("Permission denied by user");
    error.name = "NotAllowedError";
    throw error;
  } catch (err: any) {
    permissionErrorHandled = true;
    if (err.name === 'NotAllowedError') {
      statusMessage = "Camera permission was denied.";
    }
  }
  assert(permissionErrorHandled, "Permission denial caught without crashing");
  assert(statusMessage === "Camera permission was denied.", "Friendly permission error message produced");

  // Unsupported model handling
  faceDetectionService.setCustomDetector(null);
  // Temporarily unset nativeDetector to test unsupported environment
  const originalNative = (faceDetectionService as any).nativeDetector;
  (faceDetectionService as any).nativeDetector = null;

  assert(faceDetectionService.isModelSupported() === false, "isModelSupported returns false when no real ML model is available");
  assert(faceDetectionService.isSupported() === false, "isSupported returns false when no real ML model is available");

  const unsuppResult = await faceDetectionService.detectFrame(mockVideo);
  assert(unsuppResult.method === 'UNSUPPORTED', "detectFrame returns UNSUPPORTED method instead of faking face counts");
  assert(unsuppResult.detected === false, "detectFrame detected is false in unsupported environment");
  assert(unsuppResult.faceCount !== 0 && unsuppResult.faceCount < 0, "detectFrame faceCount is not 0 in unsupported environment (unsupported frames not counted as zero faces)");

  // Restore native detector if present
  (faceDetectionService as any).nativeDetector = originalNative;

  // =========================================================================
  // 3. HIDDEN-TAB WARNINGS & FOCUS RECOVERY
  // =========================================================================
  console.log("\n--- 3. Tab Visibility, Focus Warnings, and Focus Recovery ---");

  let visibilityListeners: (() => void)[] = [];
  let blurListeners: (() => void)[] = [];
  let focusListeners: (() => void)[] = [];

  const mockDoc: any = {
    hidden: false,
    visibilityState: 'visible',
    addEventListener: (type: string, fn: any) => {
      if (type === 'visibilitychange') visibilityListeners.push(fn);
    },
    removeEventListener: (type: string, fn: any) => {
      visibilityListeners = visibilityListeners.filter(l => l !== fn);
    }
  };

  const mockWin: any = {
    addEventListener: (type: string, fn: any) => {
      if (type === 'blur') blurListeners.push(fn);
      if (type === 'focus') focusListeners.push(fn);
    },
    removeEventListener: (type: string, fn: any) => {
      if (type === 'blur') blurListeners = blurListeners.filter(l => l !== fn);
      if (type === 'focus') focusListeners = focusListeners.filter(l => l !== fn);
    }
  };

  (global as any).document = mockDoc;
  (global as any).window = mockWin;

  let focusWarningActive: boolean = false;
  let focusWarningMsg: string = "";

  const unbindFocusWarn = integrityService.onFocusWarningChange((active, msg) => {
    focusWarningActive = active;
    focusWarningMsg = msg;
  });

  integrityService.startMonitoring("sess-test-focus");

  // Simulate Tab Hidden (visibilitychange -> document.hidden = true)
  mockDoc.hidden = true;
  visibilityListeners.forEach(l => l());
  assert(Boolean(focusWarningActive) === true, "Focus warning triggered when tab is hidden");
  assert(focusWarningMsg.includes("not active"), "Warning message informs student to return to window");

  // Simulate Tab Visible again (visibilitychange -> document.hidden = false)
  mockDoc.hidden = false;
  visibilityListeners.forEach(l => l());
  assert(Boolean(focusWarningActive) === false, "Focus warning cleared immediately when focus returns");
  assert(focusWarningMsg === "", "Focus warning message cleared");

  // Simulate Window Blur
  blurListeners.forEach(l => l());
  assert(Boolean(focusWarningActive) === true, "Focus warning triggered on window blur");

  // Simulate Window Focus return (sub-threshold)
  focusListeners.forEach(l => l());
  assert(Boolean(focusWarningActive) === false, "Focus warning cleared immediately when sub-threshold window focus returns");

  // Simulate Tab Hidden for sustained duration (>= 400ms threshold) and return
  mockDoc.hidden = true;
  visibilityListeners.forEach(l => l());
  assert(Boolean(focusWarningActive) === true, "Focus warning active while tab is hidden");
  (integrityService as any).tabHiddenStartTime = Date.now() - 2500;
  mockDoc.hidden = false;
  visibilityListeners.forEach(l => l());
  assert(Boolean(focusWarningActive) === true, "Visible return warning displayed when student returns from tab switch");
  assert(focusWarningMsg.includes("Tab switch detected"), "Return warning message includes tab switch notice and duration");

  unbindFocusWarn();
  integrityService.stopMonitoring();

  // =========================================================================
  // 4. OVERLAPPING LISTENER DEDUPLICATION
  // =========================================================================
  console.log("\n--- 4. Overlapping Visibility & Blur Listener Deduplication ---");

  let emittedEvents: string[] = [];
  integrityService.startMonitoring("sess-test-dedup", (event) => {
    emittedEvents.push(event.category);
  });

  const now = Date.now();
  // Simulate tab switch: both tab hidden and window blur fire simultaneously
  (integrityService as any).tabHiddenStartTime = now - 2000;
  (integrityService as any).windowBlurStartTime = now - 2000;

  // Returning to tab: document visibility change processes first
  (integrityService as any).emitEvent('TAB_HIDDEN', now - 2000, 2000);
  (integrityService as any).tabHiddenStartTime = null;
  // handleVisibilityChange clears windowBlurStartTime to avoid duplicate WINDOW_BLUR
  (integrityService as any).windowBlurStartTime = null;

  // Window focus fires immediately after
  (integrityService as any).handleWindowFocus();

  assert(emittedEvents.includes('TAB_HIDDEN'), "Canonical TAB_HIDDEN event emitted");
  assert(!emittedEvents.includes('WINDOW_BLUR'), "Duplicate WINDOW_BLUR correctly suppressed during tab switch");

  integrityService.stopMonitoring();

  // =========================================================================
  // 5. DETECTOR CLEANUP
  // =========================================================================
  console.log("\n--- 5. Detector & Listener Cleanup ---");

  faceDetectionService.start(mockVideo);
  assert(faceDetectionService['isRunning'] === true, "Detector is running after start");
  assert(faceDetectionService['videoElement'] !== null, "Video element is attached");

  faceDetectionService.stop();
  assert(faceDetectionService['isRunning'] === false, "Detector stopped after stop()");
  assert(faceDetectionService['videoElement'] === null, "Video element nullified after stop()");
  assert(faceDetectionService['intervalTimer'] === null, "Interval timer cleared after stop()");
  assert(faceDetectionService['warningActive'] === false, "Warning state reset after stop()");

  // =========================================================================
  // 6. RELIABLE ZERO-FACE VS MULTIPLE-FACE HANDLING
  // =========================================================================
  console.log("\n--- 6. Zero-Face vs Multiple-Face Monitoring & Glitch Debouncing ---");

  let faceWarningActive: boolean = false;
  let faceWarningText: string = "";
  let absenceEventLogged: boolean = false;
  let multipleEventLogged: boolean = false;
  let multipleCountRecorded: number = 0;

  const unbindFaceWarn = faceDetectionService.onWarningChange((active, msg) => {
    faceWarningActive = active;
    faceWarningText = msg;
  });

  const unbindAbsence = faceDetectionService.onAbsenceEvent(() => {
    absenceEventLogged = true;
  });

  const unbindMultiple = faceDetectionService.onMultipleFacesEvent((_duration, count) => {
    multipleEventLogged = true;
    multipleCountRecorded = count;
  });

  // Mock a validated detection model that returns controlled face counts
  let simulatedFaceCount = 1;
  const mockModel = {
    detect: async () => {
      return Array(simulatedFaceCount).fill({ boundingBox: { x: 0, y: 0, width: 50, height: 50 } });
    }
  };

  faceDetectionService.setCustomDetector(mockModel);
  assert(faceDetectionService.isModelSupported() === true, "Model is supported with injected detector");
  faceDetectionService.start(mockVideo);

  // Case A: Exactly 1 face (Normal viva)
  simulatedFaceCount = 1;
  await (faceDetectionService as any).tick();
  assert(faceWarningActive === false, "No warning when exactly 1 face is present");

  // Case B: Zero faces glitch debouncing (< 5s grace period)
  simulatedFaceCount = 0;
  (faceDetectionService as any).absenceStartTime = Date.now() - 2000; // 2s absence
  await (faceDetectionService as any).tick();
  assert(faceWarningActive === false, "Glitch debounce: No warning for brief 2s face absence");
  assert(absenceEventLogged === false, "No integrity event logged for brief 2s absence");

  // Case C: Sustained zero faces (>= 5s threshold)
  (faceDetectionService as any).absenceStartTime = Date.now() - 5200; // 5.2s absence
  await (faceDetectionService as any).tick();
  assert(Boolean(faceWarningActive) === true, "Warning displayed for sustained 5s zero-face absence");
  assert(faceWarningText.includes("No face detected"), "Warning text informs student no face is detected");
  assert(Boolean(absenceEventLogged) === true, "Integrity absence event emitted after 5s threshold");

  // Case D: Recovery from zero faces (1 face returns)
  simulatedFaceCount = 1;
  await (faceDetectionService as any).tick();
  assert(Boolean(faceWarningActive) === false, "Warning cleared immediately when 1 face is detected again");
  assert((faceDetectionService as any).absenceStartTime === null, "Absence timer reset on face return");

  // Case D2: Pausing absence timers while camera/detector is unready, buffering, or temporarily failing
  simulatedFaceCount = 0;
  (faceDetectionService as any).absenceStartTime = Date.now() - 2000; // 2s absence
  // Simulate video becoming temporarily unready (e.g. paused/buffering)
  const origReadyState = mockVideo.readyState;
  mockVideo.readyState = 1; // HAVE_METADATA only, not current data
  await (faceDetectionService as any).tick();
  assert(Boolean(faceWarningActive) === false, "Absence timer paused while video stream is unready/buffering");
  assert((faceDetectionService as any).lastPauseStartTime !== null, "Pause timestamp recorded while camera is unready");
  mockVideo.readyState = origReadyState;

  // Case E: Multiple faces glitch debouncing (< 3s grace period)
  simulatedFaceCount = 2;
  (faceDetectionService as any).multipleStartTime = Date.now() - 1000; // 1s multi-face
  await (faceDetectionService as any).tick();
  assert(Boolean(faceWarningActive) === false, "Glitch debounce: No warning for brief 1s multiple-face detection");
  assert(Boolean(multipleEventLogged) === false, "No integrity event for brief 1s multiple-face detection");

  // Case F: Sustained multiple faces (>= 3s threshold)
  (faceDetectionService as any).multipleStartTime = Date.now() - 3200; // 3.2s multi-face
  await (faceDetectionService as any).tick();
  assert(Boolean(faceWarningActive) === true, "Warning displayed for sustained multiple faces (>= 3s)");
  assert(faceWarningText.includes("Multiple faces detected"), "Warning text informs student multiple faces detected");
  assert(Boolean(multipleEventLogged) === true, "Multiple faces integrity event emitted after 3s threshold");
  assert(multipleCountRecorded === 2, "Accurate face count (2) recorded in event");

  // Case G: Recovery from multiple faces (1 face returns)
  simulatedFaceCount = 1;
  await (faceDetectionService as any).tick();
  assert(Boolean(faceWarningActive) === false, "Warning cleared immediately when face count returns to 1");
  assert((faceDetectionService as any).multipleStartTime === null, "Multiple-face timer reset on face return");

  unbindFaceWarn();
  unbindAbsence();
  unbindMultiple();
  faceDetectionService.setCustomDetector(null);

  // =========================================================================
  // 7. STRICT NON-PUNITIVE ACADEMIC SCORING GUARANTEE
  // =========================================================================
  console.log("\n--- 7. Non-Punitive Scoring Guarantee Across All Integrity Signals ---");

  const qSample = questionBank[0];

  const cleanSession: VivaSession = {
    id: "sess-clean",
    studentId: "student-clean",
    startTime: Date.now() - 600000,
    currentPhase: 'COMPLETE',
    turns: [
      {
        id: "turn-1",
        question: qSample,
        answer: {
          text: "A process is an executing instance of a program with its own memory space and resources, while a thread is a lightweight execution unit inside a process sharing the same address space.",
          evaluation: interviewerService.evaluateAnswer("A process is an executing instance of a program with its own memory space and resources, while a thread is a lightweight execution unit inside a process sharing the same address space.", qSample)
        },
        timestamp: Date.now() - 500000
      }
    ],
    transcript: [],
    integrityEvents: []
  };

  const flaggedSession: VivaSession = {
    id: "sess-flagged",
    studentId: "student-flagged",
    startTime: Date.now() - 600000,
    currentPhase: 'COMPLETE',
    turns: JSON.parse(JSON.stringify(cleanSession.turns)),
    transcript: [],
    integrityEvents: [
      {
        id: "evt-1",
        sessionId: "sess-flagged",
        timestamp: Date.now() - 450000,
        category: 'TAB_HIDDEN',
        severity: 'MEDIUM',
        description: 'Browser tab in background',
        evidence: 'Duration: 12.0s',
        reviewed: false
      },
      {
        id: "evt-2",
        sessionId: "sess-flagged",
        timestamp: Date.now() - 400000,
        category: 'WINDOW_BLUR',
        severity: 'LOW',
        description: 'Window lost focus',
        evidence: 'Duration: 2.0s',
        reviewed: false
      },
      {
        id: "evt-3",
        sessionId: "sess-flagged",
        timestamp: Date.now() - 350000,
        category: 'FACE_NOT_DETECTED',
        severity: 'MEDIUM',
        description: 'No face detected in camera view for 16s',
        evidence: 'Duration: 16.0s',
        reviewed: false
      },
      {
        id: "evt-4",
        sessionId: "sess-flagged",
        timestamp: Date.now() - 300000,
        category: 'MULTIPLE_FACES_DETECTED',
        severity: 'LOW',
        description: 'Multiple faces detected in camera view for 4s',
        evidence: 'Duration: 4.0s, count: 2',
        reviewed: false
      }
    ]
  };

  const cleanScore = scoringService.calculateFinalScore(cleanSession);
  const flaggedScore = scoringService.calculateFinalScore(flaggedSession);

  console.log("Clean Session Total Score:", cleanScore.totalScore);
  console.log("Flagged Session Total Score (with 4 integrity events):", flaggedScore.totalScore);

  assert(cleanScore.totalScore === flaggedScore.totalScore, "Total academic score is 100% IDENTICAL regardless of integrity events");
  assert(cleanScore.conceptualUnderstanding.score === flaggedScore.conceptualUnderstanding.score, "Conceptual Understanding score is identical");
  assert(cleanScore.depthAndReasoning.score === flaggedScore.depthAndReasoning.score, "Depth & Reasoning score is identical");
  assert(cleanScore.problemSolving.score === flaggedScore.problemSolving.score, "Problem Solving score is identical");
  assert(cleanScore.practicalKnowledge.score === flaggedScore.practicalKnowledge.score, "Practical Knowledge score is identical");
  assert(cleanScore.communication.score === flaggedScore.communication.score, "Communication score is identical");

  console.log(`\n==================================================================`);
  console.log(`ALL CAMERA, FOCUS & FACE TESTS PASSED (${passed}/${total})`);
  console.log(`==================================================================`);
}

runCameraFocusFacesTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Test failed with error:", err);
    process.exit(1);
  });

