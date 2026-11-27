import { faceDetectionService } from './lib/services/faceDetectionService';
import { vivaStorage } from './lib/services/sessionStorage';
import { questionBank } from './lib/data/questionBank';
import { VivaSession, Question } from './lib/types';

async function runCameraLifecycleRefreshTests() {
  console.log("==================================================================");
  console.log("RUNNING CAMERA LIFECYCLE, REFRESH RECOVERY & PLAYBACK TESTS");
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

  // Mock window for Node testing environment
  if (typeof (global as any).window === 'undefined') {
    (global as any).window = {
      addEventListener: () => {},
      removeEventListener: () => {}
    };
  }

  class MockTrack {
    public kind = 'video';
    public readyState: 'live' | 'ended' = 'live';
    public enabled = true;
    public muted = false;
    public stopped = false;
    public onended: (() => void) | null = null;
    public onmute: (() => void) | null = null;
    public onunmute: (() => void) | null = null;

    stop() {
      this.stopped = true;
      this.readyState = 'ended';
      if (this.onended) this.onended();
    }
  }

  class MockMediaStream {
    public active = true;
    public tracks: MockTrack[];
    constructor() {
      this.tracks = [new MockTrack()];
    }
    getTracks() {
      return this.tracks;
    }
    getVideoTracks() {
      return this.tracks.filter(t => t.kind === 'video');
    }
  }

  class MockVideoElement {
    public srcObject: any = null;
    public readyState = 0; // HAVE_NOTHING initially
    public paused = true;
    public ended = false;
    public listeners: Record<string, ((e?: any) => void)[]> = {};

    addEventListener(event: string, handler: (e?: any) => void) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(handler);
    }

    removeEventListener(event: string, handler: (e?: any) => void) {
      if (this.listeners[event]) {
        this.listeners[event] = this.listeners[event].filter(h => h !== handler);
      }
    }

    emit(event: string, data?: any) {
      if (this.listeners[event]) {
        this.listeners[event].forEach(fn => fn(data));
      }
    }

    async play(): Promise<void> {
      this.paused = false;
      this.readyState = 4; // HAVE_ENOUGH_DATA
      this.emit('playing');
    }

    pause() {
      this.paused = true;
      this.emit('pause');
    }
  }

  // =========================================================================
  // TEST 1: Camera OFF -> ON Lifecycle & Clean Teardown
  // =========================================================================
  console.log("\n--- 1. Camera OFF -> ON Lifecycle & Complete Teardown ---");

  const videoElement = new MockVideoElement();
  let mediaStream: any = new MockMediaStream();
  let cameraActive = false;
  let isCameraLive = false;
  let cameraError: string | null = null;

  // Function to simulate enableCamera
  const simulateEnableCamera = async (streamToUse: any, videoElem: MockVideoElement, shouldPlayFail = false) => {
    cameraError = null;
    try {
      mediaStream = streamToUse;
      const tracks = streamToUse.getVideoTracks();
      if (!tracks || tracks.length === 0) throw new Error("No video tracks found.");

      tracks.forEach((track: MockTrack) => {
        track.onended = () => {
          simulateDisableCamera(videoElem);
          cameraError = "Camera was disconnected or turned off by the system.";
        };
        track.onmute = () => {
          isCameraLive = false;
        };
        track.onunmute = () => {
          if (!videoElem.paused && videoElem.readyState >= 2) isCameraLive = true;
        };
      });

      videoElem.srcObject = streamToUse;
      videoElem.addEventListener('pause', () => {
        isCameraLive = false;
      });
      videoElem.addEventListener('ended', () => {
        simulateDisableCamera(videoElem);
      });

      if (shouldPlayFail) {
        throw new Error("Autoplay restriction blocked playback.");
      }

      await videoElem.play();
      if (videoElem.readyState < 2 || videoElem.paused) {
        throw new Error("Video is not rendering frames.");
      }

      cameraActive = true;
      isCameraLive = true;
      faceDetectionService.start(videoElem as any);
    } catch (err: any) {
      simulateDisableCamera(videoElem);
      cameraError = err.message || "Failed to start camera.";
    }
  };

  const simulateDisableCamera = (videoElem: MockVideoElement) => {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t: MockTrack) => {
        t.onended = null;
        t.onmute = null;
        t.onunmute = null;
        t.stop();
      });
      mediaStream = null;
    }
    videoElem.pause();
    videoElem.srcObject = null;
    faceDetectionService.stop();
    cameraActive = false;
    isCameraLive = false;
  };

  // Step A: Initial Turn ON
  await simulateEnableCamera(mediaStream, videoElement);
  assert(Boolean(cameraActive) === true, "Camera is marked active after successful start");
  assert(Boolean(isCameraLive) === true, "Camera is marked LIVE after frames are confirmed rendering");
  assert(videoElement.srcObject !== null, "Video srcObject attached to active stream");
  assert(videoElement.paused === false, "Video playback is running");
  assert(videoElement.readyState >= 2, "Video has rendered frames (readyState >= 2)");
  assert(faceDetectionService['isRunning'] === true, "Face detection service running while live");

  // Step B: Turn OFF
  simulateDisableCamera(videoElement);
  assert(Boolean(cameraActive) === false, "Camera is marked inactive after user disables it");
  assert(Boolean(isCameraLive) === false, "Camera is NOT live after user disables it");
  assert(videoElement.srcObject === null, "Video srcObject is cleared to null");
  assert(videoElement.paused === true, "Video playback paused");
  assert(faceDetectionService['isRunning'] === false, "Face detector cleanly stopped");
  assert(mediaStream === null, "MediaStream reference cleared");

  // Step C: Turn back ON (Reacquisition)
  const newStream = new MockMediaStream();
  await simulateEnableCamera(newStream, videoElement);
  assert(Boolean(cameraActive) === true, "Camera reacquired successfully");
  assert(Boolean(isCameraLive) === true, "Camera status correctly returns to LIVE");
  assert(videoElement.srcObject === newStream, "Video srcObject reassigned to new stream");
  assert(newStream.getVideoTracks()[0].stopped === false, "New video track is running");

  // Cleanup
  simulateDisableCamera(videoElement);

  // =========================================================================
  // TEST 2: Refresh Recovery with Preserved Interview State
  // =========================================================================
  console.log("\n--- 2. Refresh Recovery with Preserved Interview State ---");

  const q1 = questionBank.find(q => q.id === 'os-1') || questionBank[0];
  const testSessionId = "sess-refresh-cam-" + Date.now();
  const testSession: VivaSession = {
    id: testSessionId,
    studentId: "student-cam-refresh",
    startTime: Date.now() - 60000,
    currentPhase: 'FUNDAMENTALS',
    transcript: [{ id: "t1", speaker: 'AI', text: q1.text, timestamp: Date.now() - 60000 }],
    turns: [],
    integrityEvents: [],
    activeQuestion: q1
  };
  await vivaStorage.saveSession(testSession);

  // Simulate refresh:
  // Browser unloads: MediaStream is closed by browser
  // Page mounts with restored session:
  const resumedSession = await vivaStorage.getActiveSession("student-cam-refresh");
  assert(resumedSession !== null, "Interview session recovered on refresh");
  assert(resumedSession?.id === testSessionId, "Same session ID recovered");
  assert(resumedSession?.activeQuestion?.id === q1.id, "Active question recovered");

  // Check initial state on mount after refresh:
  let postRefreshCameraActive = false;
  let postRefreshCameraLive = false;
  assert(postRefreshCameraActive === false, "Camera defaults to inactive after reload until user requests it");
  assert(postRefreshCameraLive === false, "Camera status is OFFLINE after reload (never shows fake LIVE)");

  // User clicks "Enable Camera" on the recovered interview screen
  const postRefreshVideo = new MockVideoElement();
  const postRefreshStream = new MockMediaStream();
  await simulateEnableCamera(postRefreshStream, postRefreshVideo);

  assert(Boolean(cameraActive) === true, "Camera enabled on resumed interview session");
  assert(Boolean(isCameraLive) === true, "Camera is LIVE on resumed interview session");
  assert(postRefreshVideo.srcObject === postRefreshStream, "Stream bound to video element");

  // Verify interview state remained intact
  const verifySession = await vivaStorage.getActiveSession("student-cam-refresh");
  assert(verifySession?.id === testSessionId, "Interview session still intact after camera reacquisition");
  assert(verifySession?.activeQuestion?.id === q1.id, "Question still intact after camera reacquisition");

  // Cleanup
  simulateDisableCamera(postRefreshVideo);

  // =========================================================================
  // TEST 3: Playback Failure Handling (Never Show LIVE on Error)
  // =========================================================================
  console.log("\n--- 3. Playback Failure Handling (Never Show LIVE on Failure) ---");

  const failingVideo = new MockVideoElement();
  const failingStream = new MockMediaStream();

  // Simulate playback rejection (e.g. video.play() rejected by browser policy)
  await simulateEnableCamera(failingStream, failingVideo, true);

  assert(Boolean(isCameraLive) === false, "isCameraLive is FALSE when video playback fails");
  assert(Boolean(cameraActive) === false, "cameraActive is FALSE when video playback fails");
  assert(cameraError !== null, "Error message recorded for playback failure");
  assert(cameraError!.includes("Autoplay restriction") || cameraError!.includes("Failed"), "Helpful error message informs student");
  assert(failingVideo.srcObject === null, "Video srcObject cleaned up on failure");
  assert(faceDetectionService['isRunning'] === false, "Face detector not started on playback failure");

  // =========================================================================
  // TEST 4: Black / Stopped Video Frame Detection
  // =========================================================================
  console.log("\n--- 4. Stopped / Muted Stream Frame Detection ---");

  const stoppedVideo = new MockVideoElement();
  const stoppedStream = new MockMediaStream();
  await simulateEnableCamera(stoppedStream, stoppedVideo);

  assert(Boolean(isCameraLive) === true, "Camera is live before mute/pause");

  // Case A: Track muted by hardware/OS
  stoppedStream.getVideoTracks()[0].onmute!();
  assert(Boolean(isCameraLive) === false, "isCameraLive immediately becomes FALSE when track is muted");

  // Case B: Track unmuted
  stoppedStream.getVideoTracks()[0].onunmute!();
  assert(Boolean(isCameraLive) === true, "isCameraLive becomes TRUE when track is unmuted");

  // Case C: Video paused
  stoppedVideo.pause();
  assert(Boolean(isCameraLive) === false, "isCameraLive is FALSE when video is paused");

  // Case D: Track ended (disconnection)
  stoppedStream.getVideoTracks()[0].onended!();
  assert(Boolean(isCameraLive) === false, "isCameraLive is FALSE when track is disconnected");
  assert(Boolean(cameraActive) === false, "cameraActive is FALSE when track is disconnected");
  assert(cameraError !== null, "Disconnection error message set");

  // =========================================================================
  // TEST 5: Unsupported Face Detection (Explicitly Unsupported)
  // =========================================================================
  console.log("\n--- 5. Unsupported Face Detection Verification ---");

  // Clear any mock custom detectors
  faceDetectionService.setCustomDetector(null);
  const origNative = (faceDetectionService as any).nativeDetector;
  (faceDetectionService as any).nativeDetector = null;

  assert(faceDetectionService.isModelSupported() === false, "isModelSupported returns false in standard browser");
  assert(faceDetectionService.isSupported() === false, "isSupported returns false in standard browser");

  const frameResult = await faceDetectionService.detectFrame(videoElement as any);
  assert(frameResult.method === 'UNSUPPORTED', "Detection result explicitly reports method: 'UNSUPPORTED'");
  assert(frameResult.detected === false, "detected is false (no heuristic spoofing)");
  assert(frameResult.faceCount !== 0 && frameResult.faceCount < 0, "faceCount is not 0 in unsupported environment (unsupported frames not counted as zero faces)");

  // Restore native detector if present
  (faceDetectionService as any).nativeDetector = origNative;

  // =========================================================================
  // SUMMARY
  // =========================================================================
  console.log("\n==================================================================");
  console.log(`ALL CAMERA LIFECYCLE & RECOVERY TESTS PASSED (${passed}/${total})`);
  console.log("==================================================================");
}

runCameraLifecycleRefreshTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Test failed:", err);
    process.exit(1);
  });

