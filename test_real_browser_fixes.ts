import assert from 'node:assert';
import { integrityService } from './lib/services/integrityService';
import { FaceDetectionService } from './lib/services/faceDetectionService';
import { ServerDatabase } from './lib/server/db';
import { scoringService } from './lib/services/scoringService';
import { VivaSession, VivaTurn, Question } from './lib/types';

async function runRegressionSuite() {
  console.log('🧪 Starting Regression Suite for Real-Browser Viva-AI Fixes...\n');

  // Setup mock global environment for Node.js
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

  // ==========================================
  // Test 1: Tab-Switch Warning & 6s Duration
  // ==========================================
  console.log('--- Test 1: Tab-Switch Warning & 6-Second Persistence ---');
  let focusWarnState = false;
  let focusWarnMsg = '';
  const unbindWarn = integrityService.onFocusWarningChange((active, msg) => {
    focusWarnState = active;
    focusWarnMsg = msg;
  });

  integrityService.startMonitoring('test-session-tab-switch');

  // Simulate tab hide for 1.5 seconds
  mockDoc.hidden = true;
  mockDoc.visibilityState = 'hidden';
  (integrityService as any).tabHiddenStartTime = Date.now() - 1500;

  // Simulate student returning (visibilitychange hidden -> false)
  mockDoc.hidden = false;
  mockDoc.visibilityState = 'visible';
  (integrityService as any).handleVisibilityChange();

  assert.strictEqual(focusWarnState, true, 'Student warning must become active on return');
  assert.match(focusWarnMsg, /Tab switch detected/, 'Message must clearly state tab switch detected');

  // Simulate immediate window.focus and window.blur events right after returning (browser bounce)
  (integrityService as any).handleWindowFocus();
  assert.strictEqual(focusWarnState, true, 'Warning must remain active despite subsequent window.focus');

  (integrityService as any).handleWindowBlur();
  assert.strictEqual(focusWarnState, true, 'Warning must remain active despite subsequent window.blur within 6s');

  assert.ok((integrityService as any).returnWarningUntil > Date.now(), 'returnWarningUntil must be in the future');

  // Clean up
  unbindWarn();
  integrityService.stopMonitoring();
  console.log('✅ Test 1 Passed: Tab-switch warning fires and remains locked for 6s.\n');

  // ==========================================
  // Test 2: Unsupported Detector Frames Never Count as 0 Faces
  // ==========================================
  console.log('--- Test 2: Unsupported Detector Frames Exclusion ---');
  const detector = new FaceDetectionService();

  // Mock video element that is paused / not ready
  const unreadyVideo = {
    readyState: 0,
    paused: true,
    ended: false,
    videoWidth: 0,
    videoHeight: 0,
  } as any;

  const unreadyResult = await detector.detectFrame(unreadyVideo);
  assert.strictEqual(unreadyResult.method, 'UNSUPPORTED', 'Unready video must yield UNSUPPORTED method');
  assert.strictEqual(unreadyResult.faceCount, -1, 'Unready video must return faceCount -1, never 0');

  // Telemetry getters
  const status = detector.getDetectorStatus();
  assert.strictEqual(status.lastResult?.faceCount, -1, 'Detector status must reflect unready face count');
  assert.strictEqual(status.lastResult?.method, 'UNSUPPORTED', 'Detector status must reflect UNSUPPORTED');

  console.log('✅ Test 2 Passed: Unsupported detector frames are never counted as zero faces.\n');

  // ==========================================
  // Test 3: Multiple Faces 3s Debounce & 1-Face Immediate Clear
  // ==========================================
  console.log('--- Test 3: Multiple Faces 3s Detection & 1-Face Clearing ---');
  let multiFaceEventFired = false;
  let multiWarningActive = false;
  let multiWarningMsg = '';

  detector.onMultipleFacesEvent(() => {
    multiFaceEventFired = true;
  });
  detector.onWarningChange((active, msg) => {
    multiWarningActive = active;
    multiWarningMsg = msg;
  });

  // Inject a mock custom detector simulating 2 faces
  let mockFaceCount = 2;
  detector.setCustomDetector({
    detect: async () => mockFaceCount,
  });

  const readyVideo = {
    readyState: 4,
    paused: false,
    ended: false,
    videoWidth: 640,
    videoHeight: 480,
  } as any;

  detector.start(readyVideo);

  // Tick 1: 0ms
  await (detector as any).tick();
  assert.strictEqual(multiFaceEventFired, false, 'Multi-face event must not fire immediately');
  assert.strictEqual(multiWarningActive, false, 'Warning must not fire before 3s continuous detection');

  // Advance multi-face timer by 3200ms
  (detector as any).multipleStartTime = Date.now() - 3200;

  // Tick 2: >= 3000ms
  await (detector as any).tick();
  assert.strictEqual(multiFaceEventFired, true, 'Multi-face event must fire after 3s continuous detection');
  assert.strictEqual(multiWarningActive, true, 'Multi-face warning must be active');
  assert.match(multiWarningMsg, /Multiple faces detected/, 'Warning text must mention multiple faces');

  // Student returns to exactly 1 face:
  mockFaceCount = 1;
  await (detector as any).tick();
  assert.strictEqual(multiWarningActive, false, 'Warning must clear immediately when exactly 1 face is detected');
  assert.strictEqual((detector as any).multipleStartTime, null, 'multiStartTime must be reset to null');

  detector.stop();
  console.log('✅ Test 3 Passed: Multiple faces triggers after 3s and clears immediately on 1 face.\n');

  // ==========================================
  // Test 4: Duplicate Transcript Deduplication
  // ==========================================
  console.log('--- Test 4: Duplicate Transcript Deduplication ---');
  const db = new ServerDatabase(':memory:');

  const question: Question = {
    id: 'dbms-1',
    text: 'Explain 3NF',
    subject: 'Database Systems',
    topic: 'Database Systems',
    difficulty: 'medium',
    expectedConcepts: [{ concept: 'transitive dependency', weight: 100 }],
  };

  const testSession: VivaSession = {
    id: 'sess-transcript-dedup',
    studentId: 'stud-dedup',
    startTime: Date.now() - 60000,
    currentPhase: 'DEPTH',
    turns: [],
    transcript: [
      { id: 't1', speaker: 'AI', text: 'Explain 3NF', timestamp: Date.now() - 50000 },
      { id: 't2', speaker: 'STUDENT', text: 'rape', timestamp: Date.now() - 40000, turnId: 'turn-1' },
      // Duplicate insertion attempt:
      { id: 't3', speaker: 'STUDENT', text: 'rape', timestamp: Date.now() - 39000, turnId: 'turn-1' },
      { id: 't4', speaker: 'AI', text: 'Explain 3NF', timestamp: Date.now() - 35000 },
      // Legitimate second turn response:
      { id: 't5', speaker: 'STUDENT', text: 'No transitive dependencies', timestamp: Date.now() - 20000, turnId: 'turn-2' },
    ],
    integrityEvents: [],
  };

  db.saveSession(testSession);
  const retrieved = db.getSession('sess-transcript-dedup');
  assert.ok(retrieved, 'Session must exist');

  // Ensure consecutive duplicate student responses for turn-1 are deduplicated
  const studentTurn1Transcripts = retrieved.transcript.filter(t => t.speaker === 'STUDENT' && t.turnId === 'turn-1');
  assert.strictEqual(studentTurn1Transcripts.length, 1, 'Only 1 student transcript segment must exist for turn-1');

  // Ensure legitimate turn-2 is preserved
  const studentTurn2Transcripts = retrieved.transcript.filter(t => t.speaker === 'STUDENT' && t.turnId === 'turn-2');
  assert.strictEqual(studentTurn2Transcripts.length, 1, 'Legitimate turn-2 transcript segment must be preserved');

  console.log('✅ Test 4 Passed: Duplicate transcript entries deduplicated while preserving distinct turns.\n');

  // ==========================================
  // Test 5: Inconsistent Completion Status & Score Consistency
  // ==========================================
  console.log('--- Test 5: Completed Session Status & Rubric Score Consistency ---');
  const evaluatedTurn: VivaTurn = {
    id: 'turn-completed-1',
    question,
    answer: {
      text: 'A relation is in 3NF if it is in 2NF and has no transitive dependencies.',
      evaluation: {
        score: 4,
        level: 'STRONG',
        reason: 'Solid understanding of 3NF.',
        matchedConcepts: ['transitive dependency'],
        missingConcepts: [],
        relevance: 'RELEVANT',
        disposition: 'ANSWERED',
      },
    },
    timestamp: Date.now() - 10000,
  };

  // Create a completed session WITHOUT a score initially in DB
  const completedWithoutScore: VivaSession = {
    id: 'sess-completed-score-check',
    studentId: 'stud-score-consistent',
    startTime: Date.now() - 600000,
    endTime: Date.now() - 100000,
    currentPhase: 'COMPLETE',
    turns: [evaluatedTurn],
    transcript: [],
    integrityEvents: [],
  };

  db.saveSession(completedWithoutScore);

  // When getSession is called, it must automatically compute score from the actual completed rubric
  const loadedCompleted = db.getSession('sess-completed-score-check');
  assert.ok(loadedCompleted, 'Completed session must be loaded');
  assert.strictEqual(loadedCompleted.currentPhase, 'COMPLETE', 'Phase must be COMPLETE');
  assert.ok(loadedCompleted.score, 'Score must NOT be null or undefined for completed session');
  assert.ok(loadedCompleted.score.totalScore > 0, 'Score total must be computed (>0)');
  assert.strictEqual(typeof loadedCompleted.score.conceptualUnderstanding.score, 'number');

  // Verify scoring service computes deterministic score from actual rubrics
  const expectedScore = scoringService.calculateFinalScore(completedWithoutScore);
  assert.strictEqual(loadedCompleted.score.totalScore, expectedScore.totalScore, 'Score must match calculated rubric score exactly');

  console.log(`✅ Test 5 Passed: Completed session score computed consistently (${loadedCompleted.score.totalScore} / 100).\n`);

  console.log('🎉 ALL 5 REGRESSION TESTS PASSED SUCCESSFULLY!');
}

runRegressionSuite().catch(err => {
  console.error('❌ Regression suite failed:', err);
  process.exit(1);
});
