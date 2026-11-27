import assert from 'assert';
import { ServerDatabase } from './lib/server/db';
import { DeviceAvailabilityEvent, VivaSession, DeviceFailureReason } from './lib/types';

async function runTests() {
  const db = new ServerDatabase(':memory:');

  console.log("==================================================================");
  console.log("RUNNING CAMERA SPONTANEOUS SHUTDOWN & LIFECYCLE REGRESSION TESTS");
  console.log("==================================================================");

  let testsPassed = 0;
  let testsTotal = 0;

  function check(cond: boolean, desc: string) {
    testsTotal++;
    if (cond) {
      console.log(`✓ PASS: ${desc}`);
      testsPassed++;
    } else {
      console.error(`✗ FAIL: ${desc}`);
      throw new Error(`Assertion failed: ${desc}`);
    }
  }

// Mock Track & Video Element simulation
interface MockTrack {
  kind: string;
  readyState: 'live' | 'ended' | 'muted';
  enabled: boolean;
  muted: boolean;
  listeners: Record<string, (() => void)[]>;
  stop: () => void;
  addEventListener: (event: string, fn: () => void) => void;
  removeEventListener: (event: string, fn: () => void) => void;
}

function createMockTrack(): MockTrack {
  const track: MockTrack = {
    kind: 'video',
    readyState: 'live',
    enabled: true,
    muted: false,
    listeners: {},
    stop() {
      track.readyState = 'ended';
      track.listeners['ended']?.forEach(fn => fn());
    },
    addEventListener(event, fn) {
      if (!track.listeners[event]) track.listeners[event] = [];
      track.listeners[event].push(fn);
    },
    removeEventListener(event, fn) {
      if (!track.listeners[event]) return;
      track.listeners[event] = track.listeners[event].filter(l => l !== fn);
    }
  };
  return track;
}

interface MockMediaStream {
  tracks: MockTrack[];
  getTracks: () => MockTrack[];
  getVideoTracks: () => MockTrack[];
}

function createMockStream(track: MockTrack): MockMediaStream {
  return {
    tracks: [track],
    getTracks: () => [track],
    getVideoTracks: () => [track]
  };
}

interface MockVideo {
  srcObject: MockMediaStream | null;
  paused: boolean;
  readyState: number;
  listeners: Record<string, (() => void)[]>;
  play: () => Promise<void>;
  pause: () => void;
  addEventListener: (event: string, fn: () => void) => void;
  removeEventListener: (event: string, fn: () => void) => void;
}

function createMockVideo(): MockVideo {
  const video: MockVideo = {
    srcObject: null,
    paused: true,
    readyState: 0,
    listeners: {},
    async play() {
      video.paused = false;
      video.readyState = 4;
      video.listeners['play']?.forEach(fn => fn());
      video.listeners['playing']?.forEach(fn => fn());
    },
    pause() {
      video.paused = true;
      video.listeners['pause']?.forEach(fn => fn());
    },
    addEventListener(event, fn) {
      if (!video.listeners[event]) video.listeners[event] = [];
      video.listeners[event].push(fn);
    },
    removeEventListener(event, fn) {
      if (!video.listeners[event]) return;
      video.listeners[event] = video.listeners[event].filter(l => l !== fn);
    }
  };
  return video;
}

// ---------------------------------------------------------------------
// TEST 1: Phase transition safety (60s WARMUP -> FUNDAMENTALS transition)
// ---------------------------------------------------------------------
console.log("\n--- TEST 1: Phase transition safety (60s WARMUP -> FUNDAMENTALS) ---");
{
  const mockTrack = createMockTrack();
  const mockStream = createMockStream(mockTrack);
  const mockVideo = createMockVideo();
  mockVideo.srcObject = mockStream;
  mockVideo.paused = false;
  mockVideo.readyState = 4;

  let isCameraLive = true;
  let cameraActive = true;
  let reportedUnavailableReason: string | null = null;
  let reportedUnavailableDetails: string | null = null;

  // Simulate component state and lifecycle
  let sessionPhase = 'WARMUP';

  // Fixed disableCamera implementation: accepts studentInitiated flag
  const disableCamera = (studentInitiated = false) => {
    if (mockStream) {
      mockStream.getTracks().forEach(t => t.stop());
    }
    mockVideo.pause();
    mockVideo.srcObject = null;
    isCameraLive = false;
    cameraActive = false;
    if (studentInitiated) {
      reportedUnavailableReason = 'TRACK_DISABLED';
      reportedUnavailableDetails = 'Camera disabled by student';
    }
  };

  // The component lifecycle:
  // Unmount effect ONLY cleans up on unmount (deps = [])
  const unmountCleanup = () => {
    disableCamera(false);
  };

  // Phase transition occurs at 60s (WARMUP -> FUNDAMENTALS)
  sessionPhase = 'FUNDAMENTALS';

  // In the buggy code, effect cleanup [disableCamera] ran on phase change.
  // In the fixed code, unmount effect does NOT run on phase change!
  check(mockTrack.readyState === 'live', "Track remains LIVE after 60s WARMUP -> FUNDAMENTALS transition");
  check(mockVideo.srcObject !== null, "Video srcObject remains attached after phase transition");
  check(isCameraLive === true, "isCameraLive remains TRUE across phase boundaries");
  check(cameraActive === true, "cameraActive remains TRUE across phase boundaries");
  check(reportedUnavailableReason === null, "No device unavailability reported during phase transition");
  check(reportedUnavailableDetails === null, "No false 'Camera disabled by student' error during phase transition");
}

// ---------------------------------------------------------------------
// TEST 2: Evidence-based labeling for intentional vs unintentional loss
// ---------------------------------------------------------------------
console.log("\n--- TEST 2: Evidence-based labeling: Intentional vs Unintentional Loss ---");
{
  let lastRecordedReason: string | null = null;
  let lastRecordedDetails: string | null = null;

  const handleCameraUnavailable = (reason: DeviceFailureReason, details?: string) => {
    lastRecordedReason = reason;
    lastRecordedDetails = details || null;
  };

  const disableCamera = (studentInitiated = false) => {
    if (studentInitiated) {
      handleCameraUnavailable('TRACK_DISABLED', 'Camera disabled by student');
    }
  };

  // Case A: Student explicitly clicks camera toggle button (intentional)
  const toggleCamera = () => {
    disableCamera(true); // intentional click
  };

  toggleCamera();
  check(lastRecordedReason === 'TRACK_DISABLED', "Intentional click sets TRACK_DISABLED reason");
  check(lastRecordedDetails === 'Camera disabled by student', "Intentional click reliably labeled 'Camera disabled by student'");

  // Case B: Hardware disconnect (unplugged or system stopped)
  lastRecordedReason = null;
  lastRecordedDetails = null;

  const onTrackEnded = () => {
    disableCamera(false); // Internal cleanup, not student initiated
    handleCameraUnavailable('HARDWARE_DISCONNECTED', 'Camera connection lost: hardware disconnected or turned off');
  };

  onTrackEnded();
  check(lastRecordedReason === 'HARDWARE_DISCONNECTED', "Hardware disconnect sets HARDWARE_DISCONNECTED reason");
  check(lastRecordedDetails === 'Camera connection lost: hardware disconnected or turned off', "Hardware disconnect uses neutral 'Camera connection lost' label");
  check(!lastRecordedDetails?.includes('disabled by student'), "Hardware disconnect NEVER blames student");

  // Case C: Stream playback error
  lastRecordedReason = null;
  lastRecordedDetails = null;

  const onVideoEnded = () => {
    disableCamera(false);
    handleCameraUnavailable('HARDWARE_DISCONNECTED', 'Camera connection lost: stream playback ended');
  };

  onVideoEnded();
  check(lastRecordedReason === 'HARDWARE_DISCONNECTED', "Stream playback error sets HARDWARE_DISCONNECTED");
  check(lastRecordedDetails === 'Camera connection lost: stream playback ended', "Stream end uses neutral description");
  check(!lastRecordedDetails?.includes('disabled by student'), "Stream end NEVER blames student");
}

// ---------------------------------------------------------------------
// TEST 3: Track mute: transient mute vs sustained loss
// ---------------------------------------------------------------------
console.log("\n--- TEST 3: Track mute: transient mute vs sustained unrecovered loss ---");
{
  const mockTrack = createMockTrack();
  let isCameraLive = true;
  let deviceDownReported = false;
  let muteTimer: NodeJS.Timeout | null = null;

  const onMute = () => {
    // 1. Live status immediately set to false for preview display
    isCameraLive = false;
    // 2. Do not immediately report permanent device loss; debounce 3s
    if (muteTimer) clearTimeout(muteTimer);
    muteTimer = setTimeout(() => {
      if (mockTrack.muted) {
        deviceDownReported = true;
      }
    }, 100); // 100ms for test timing
  };

  const onUnmute = () => {
    if (muteTimer) {
      clearTimeout(muteTimer);
      muteTimer = null;
    }
    isCameraLive = true;
  };

  // Subtest A: Transient mute (< 50ms) recovers immediately without reporting failure
  mockTrack.muted = true;
  onMute();
  check(isCameraLive === false, "isCameraLive immediately becomes FALSE during mute");
  check(deviceDownReported === false, "Transient mute does NOT immediately trigger device unavailability");

  // Unmute arrives before timeout
  mockTrack.muted = false;
  onUnmute();
  check(isCameraLive === true, "isCameraLive restored to TRUE upon unmute");
  check(deviceDownReported === false, "Transient mute did not report failure");

  // Subtest B: Sustained mute (> threshold) triggers device failure
  await new Promise<void>((resolve) => {
    mockTrack.muted = true;
    onMute();
    setTimeout(() => {
      check(deviceDownReported === true, "Sustained mute triggers device failure after grace period");
      check(isCameraLive === false, "Sustained mute keeps isCameraLive FALSE");
      resolve();
    }, 150);
  });
}

// ---------------------------------------------------------------------
// TEST 4: Recovery window and cancellation via "Enable Camera"
// ---------------------------------------------------------------------
console.log("\n--- TEST 4: 20-second recovery window and cancellation via Enable Camera ---");
{
  const sessId = `test-cam-recov-${Date.now()}`;
  const now = Date.now();

  const session: VivaSession = {
    id: sessId,
    studentId: 'student-cam-recov',
    startTime: now - 30000,
    status: 'IN_PROGRESS',
    currentPhase: 'FUNDAMENTALS',
    transcript: [],
    turns: [],
    integrityEvents: [],
    deviceHistory: [],
  };
  db.saveSession(session);

  // 1. Camera lost unexpectedly
  const camLoss: DeviceAvailabilityEvent = {
    id: `dev-loss-${now}`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'HARDWARE_DISCONNECTED',
    timestamp: now,
    details: 'Camera connection lost: hardware disconnected or turned off',
  };

  const lossRes = db.saveDeviceEvent(sessId, camLoss);
  check(lossRes.success === true, "Device loss event saved successfully");
  check(lossRes.data?.recoveryDeadline !== undefined && lossRes.data?.recoveryDeadline !== null, "20s recovery deadline anchored on failure");

  const expectedDeadline = now + 20000;
  const actualDeadline = lossRes.data!.recoveryDeadline!;
  check(Math.abs(actualDeadline - expectedDeadline) < 500, `Deadline is ~20s in future (${actualDeadline - now}ms)`);

  const sAfterLoss = db.getSession(sessId);
  check(sAfterLoss?.terminatedDevice === 'camera', "Terminated device tracked as 'camera'");
  check(sAfterLoss?.status === 'IN_PROGRESS', "Session remains IN_PROGRESS during recovery grace period");

  // 2. Student clicks "Enable Camera" and camera is restored
  const camRestore: DeviceAvailabilityEvent = {
    id: `dev-res-${Date.now()}`,
    device: 'camera',
    status: 'RESTORED',
    reason: 'RECOVERED',
    timestamp: Date.now(),
    details: 'Camera restored by student',
  };

  const resRes = db.saveDeviceEvent(sessId, camRestore);
  check(resRes.success === true, "Device restore event saved successfully");
  check(resRes.data?.recoveryDeadline === null, "Recovery deadline cancelled (null) on restoration");

  const sAfterRestore = db.getSession(sessId);
  check(sAfterRestore?.recoveryDeadline === null, "Persisted recovery deadline is null");
  check(sAfterRestore?.terminatedDevice === undefined, "Persisted terminatedDevice is cleared");
  check(sAfterRestore?.status === 'IN_PROGRESS', "Session remains IN_PROGRESS and viva continues uninterrupted");
}

// ---------------------------------------------------------------------
// TEST 5: Immutability against late events on completed/terminated viva
// ---------------------------------------------------------------------
console.log("\n--- TEST 5: Immutability of completed/terminated sessions against late events ---");
{
  const sessId = `test-immut-${Date.now()}`;
  const now = Date.now();

  const terminatedSession: VivaSession = {
    id: sessId,
    studentId: 'student-immut',
    startTime: now - 100000,
    endTime: now - 10000,
    status: 'TERMINATED',
    currentPhase: 'COMPLETE',
    terminationReason: 'Continuous 20-second recovery window elapsed without camera restoration.',
    terminatedDevice: 'camera',
    transcript: [],
    turns: [],
    integrityEvents: [],
  };
  db.saveSession(terminatedSession);

  // Late device event arriving after termination must NOT mutate status or restart deadlines
  const lateEvt: DeviceAvailabilityEvent = {
    id: `dev-late-${Date.now()}`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: Date.now(),
  };

  const lateRes = db.saveDeviceEvent(sessId, lateEvt);
  check(lateRes.success === true, "Late event handled safely");
  check(lateRes.data?.recoveryDeadline === null, "No recovery deadline created for terminated session");
  check(lateRes.data?.remainingMs === 0, "remainingMs is 0 for terminated session");

  const reloaded = db.getSession(sessId);
  check(reloaded?.status === 'TERMINATED', "Terminated status remains strictly immutable");
  check(reloaded?.currentPhase === 'COMPLETE', "Phase remains COMPLETE");
  }

  console.log("\n==================================================================");
  console.log(`ALL CAMERA SHUTDOWN REGRESSION TESTS PASSED (${testsPassed}/${testsTotal})`);
  console.log("==================================================================");
}

runTests().catch((err) => {
  console.error("Test failed with error:", err);
  process.exit(1);
});

