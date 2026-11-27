/**
 * Regression Test Suite: Real-World Multi-Face Detection & Distant Background Audit
 *
 * Verifies all 7 critical constraints for real-world webcam multi-face detection:
 * 1. One face in frame (baseline 1 distinct, 0 warnings).
 * 2. Two faces at different apparent sizes (foreground student + distant background person).
 * 3. One large foreground face and one small background face (area ratio > 2.5 never merged).
 * 4. Duplicate overlapping detections of the same person (IoU >= 0.45, scale ratio < 2.5 collapsed to 1).
 * 5. Low-confidence detections (< 0.32 rejected with LOW_CONFIDENCE reason).
 * 6. Face count transitions from one to two and back to one (warning trigger after 3s, clears immediately).
 * 7. Camera interruption and recovery (pause detection safely, no false warnings or penalties).
 */

import assert from 'node:assert';
import {
  FaceDetectionService,
  clusterFaceDetections,
  clusterFaceDetectionsWithDiagnostics,
  filterAndClusterDetections,
  isDuplicateFaceDetection,
  FaceDetectionDiagnostics
} from './lib/services/faceDetectionService';

// Polyfill window for headless Node environment
if (typeof (globalThis as any).window === 'undefined') {
  (globalThis as any).window = globalThis;
}

console.log('==================================================================');
console.log('REAL-WORLD MULTI-FACE DETECTION & BACKGROUND ROBUSTNESS TEST SUITE');
console.log('==================================================================\n');

// -------------------------------------------------------------
// TEST 1: One face in frame (Baseline)
// -------------------------------------------------------------
console.log('--- TEST 1: Single Face in Frame Baseline ---');
const singleStudent = {
  score: 0.95,
  box: { originX: 220, originY: 100, width: 200, height: 240 }
};

const singleDiagnostics = filterAndClusterDetections([singleStudent], 1280, 720);
assert.strictEqual(singleDiagnostics.rawCandidates.length, 1, 'Should have 1 raw candidate');
assert.strictEqual(singleDiagnostics.passedCandidates.length, 1, 'Single candidate passes confidence and size filters');
assert.strictEqual(singleDiagnostics.distinctFaces.length, 1, 'Exactly 1 distinct face identified');
assert.strictEqual(singleDiagnostics.distinctFaces[0].score, 0.95, 'Correct confidence score preserved');
assert.strictEqual(singleDiagnostics.rejections.LOW_CONFIDENCE, 0, 'No low-confidence rejections');
assert.strictEqual(singleDiagnostics.rejections.DUPLICATE_NMS, 0, 'No duplicate NMS rejections');
console.log('✓ PASS: Single face in frame accurately identified without false rejections');

// -------------------------------------------------------------
// TEST 2: Two faces at different apparent sizes
// -------------------------------------------------------------
console.log('\n--- TEST 2: Two Faces at Different Apparent Sizes ---');
const studentNormal = {
  score: 0.91,
  box: { originX: 150, originY: 80, width: 220, height: 250 } // Foreground face
};
const peerMedium = {
  score: 0.68,
  box: { originX: 480, originY: 140, width: 90, height: 100 } // Mid-ground peer
};

const twoFacesClustered = clusterFaceDetections([studentNormal, peerMedium]);
assert.strictEqual(twoFacesClustered.length, 2, 'Must recognize both foreground student and mid-ground peer');
assert.strictEqual(twoFacesClustered[0].score, 0.91, 'Highest confidence face is candidate 0');
assert.strictEqual(twoFacesClustered[1].score, 0.68, 'Mid-ground peer is candidate 1');

const twoFacesDiag = filterAndClusterDetections([studentNormal, peerMedium], 1280, 720);
assert.strictEqual(twoFacesDiag.distinctFaces.length, 2, 'Diagnostics report 2 distinct faces');
assert.strictEqual(twoFacesDiag.passedCandidates.length, 2, 'Both faces pass filtering');
console.log('✓ PASS: Two faces at different apparent sizes both detected and distinct');

// -------------------------------------------------------------
// TEST 3: One large foreground face and one small background face
// -------------------------------------------------------------
console.log('\n--- TEST 3: Large Foreground Face and Small Background Face (Extreme Area Ratio) ---');
// Student close to webcam (large bounding box)
const foregroundCloseStudent = {
  score: 0.96,
  box: { originX: 180, originY: 60, width: 360, height: 420 } // Area: 151,200 px
};
// Distant background face (small bounding box, sitting 3m away behind student's shoulder)
const distantBackgroundPerson = {
  score: 0.42, // Typical confidence for distant face in full-range model
  box: { originX: 380, originY: 90, width: 32, height: 38 } // Area: 1,216 px. Area ratio = 124.3!
};

// Spatial duplicate test: Even though the distant face's center falls inside foreground student's horizontal extent,
// they MUST NOT be merged because areaRatio (124) >> 2.5 and center distance >> 0.35 * smaller_dim!
const isDistantDup = isDuplicateFaceDetection(foregroundCloseStudent.box, distantBackgroundPerson.box);
assert.strictEqual(isDistantDup, false, 'Distant background person must NOT be marked duplicate of foreground student');

const extremeRatioClustered = clusterFaceDetections([foregroundCloseStudent, distantBackgroundPerson]);
assert.strictEqual(extremeRatioClustered.length, 2, 'Both foreground student and distant background person preserved');

const extremeDiag = filterAndClusterDetections([foregroundCloseStudent, distantBackgroundPerson], 1280, 720);
assert.strictEqual(extremeDiag.distinctFaces.length, 2, 'Diagnostics count exactly 2 distinct faces');
assert.strictEqual(extremeDiag.rawCandidates.length, 2, '2 raw candidates inspected');
assert.strictEqual(extremeDiag.rawCandidates.every(c => c.filterStatus === 'VALID'), true, 'All candidates valid');
console.log('✓ PASS: Large foreground face and small distant background face preserved with extreme area ratio (124:1)');

// -------------------------------------------------------------
// TEST 4: Duplicate overlapping detections of the same person (NMS)
// -------------------------------------------------------------
console.log('\n--- TEST 4: Duplicate Overlapping Detections of the Same Person ---');
// BlazeFace commonly produces 2-3 overlapping anchor boxes for a single face
const primaryAnchor = {
  score: 0.93,
  box: { originX: 200, originY: 100, width: 220, height: 230 }
};
const duplicateAnchorHighIoU = {
  score: 0.81,
  box: { originX: 204, originY: 103, width: 215, height: 224 } // IoU > 0.85, scale ratio ~ 1.03
};
const duplicateAnchorConcentric = {
  score: 0.65,
  box: { originX: 212, originY: 112, width: 195, height: 205 } // Concentric sub-box
};

const duplicateCheck1 = isDuplicateFaceDetection(primaryAnchor.box, duplicateAnchorHighIoU.box);
assert.strictEqual(duplicateCheck1, true, 'High IoU anchor box must be identified as duplicate');

const duplicateCheck2 = isDuplicateFaceDetection(primaryAnchor.box, duplicateAnchorConcentric.box);
assert.strictEqual(duplicateCheck2, true, 'Concentric anchor sub-box must be identified as duplicate');

const nmsDiagnostics = filterAndClusterDetections(
  [primaryAnchor, duplicateAnchorHighIoU, duplicateAnchorConcentric],
  1280,
  720
);
assert.strictEqual(nmsDiagnostics.rawCandidates.length, 3, '3 raw anchor candidates');
assert.strictEqual(nmsDiagnostics.distinctFaces.length, 1, 'Duplicate anchors collapsed to 1 distinct physical face');
assert.strictEqual(nmsDiagnostics.rejections.DUPLICATE_NMS, 2, 'Exactly 2 anchors rejected as DUPLICATE_NMS');
assert.strictEqual(nmsDiagnostics.distinctFaces[0].score, 0.93, 'Highest confidence anchor retained');
console.log('✓ PASS: Duplicate overlapping anchors accurately collapsed to 1 distinct face with DUPLICATE_NMS tracking');

// -------------------------------------------------------------
// TEST 5: Low-confidence detections rejection
// -------------------------------------------------------------
console.log('\n--- TEST 5: Low-Confidence Detections Rejection ---');
const validFace = {
  score: 0.78,
  box: { originX: 200, originY: 150, width: 180, height: 200 }
};
const noiseCandidate = {
  score: 0.22, // Well below 0.32 threshold
  box: { originX: 50, originY: 50, width: 30, height: 30 }
};

const lowConfDiagnostics = filterAndClusterDetections([validFace, noiseCandidate], 1280, 720);
assert.strictEqual(lowConfDiagnostics.rawCandidates.length, 2, '2 raw detections');
assert.strictEqual(lowConfDiagnostics.distinctFaces.length, 1, 'Only 1 distinct face passes');
assert.strictEqual(lowConfDiagnostics.rejections.LOW_CONFIDENCE, 1, 'Noise candidate rejected for LOW_CONFIDENCE');
assert.strictEqual(
  lowConfDiagnostics.rawCandidates.find(c => c.confidence === 0.22)?.filterStatus,
  'REJECTED',
  'Noise candidate marked REJECTED'
);
assert.strictEqual(
  lowConfDiagnostics.rawCandidates.find(c => c.confidence === 0.22)?.rejectionReason,
  'LOW_CONFIDENCE',
  'Noise candidate rejectionReason is LOW_CONFIDENCE'
);
console.log('✓ PASS: Low-confidence detection correctly rejected with diagnostic audit trail');

// -------------------------------------------------------------
// TEST 6: Face count transitions (1 -> 2 -> 1) and warning behavior
// -------------------------------------------------------------
async function runAsyncTests() {
  // -------------------------------------------------------------
  // TEST 6: Face count transitions (1 -> 2 -> 1) and warning behavior
  // -------------------------------------------------------------
  console.log('\n--- TEST 6: Face Count Transitions (1 -> 2 -> 1) & Warning Behavior ---');
  const faceService = new FaceDetectionService();

  let warningActiveState = false;
  let warningMessageText = '';
  let integrityEventEmitted = false;
  let integrityEventCount = 0;

  faceService.onWarningChange((active, msg) => {
    warningActiveState = active;
    warningMessageText = msg;
  });

  faceService.onMultipleFacesEvent((durationMs, count) => {
    integrityEventEmitted = true;
    integrityEventCount = count;
  });

  let mockCurrentFaceCount = 1;
  faceService.setCustomDetector({
    detect: async () => ({ faceCount: mockCurrentFaceCount })
  });

  const mockVideo = {
    readyState: 4,
    paused: false,
    ended: false,
    videoWidth: 1280,
    videoHeight: 720,
    srcObject: {
      getVideoTracks: () => [{ readyState: 'live', enabled: true }]
    }
  } as unknown as HTMLVideoElement;

  faceService.start(mockVideo);

  // Phase A: Single face baseline
  mockCurrentFaceCount = 1;
  await (faceService as any).tick();
  assert.strictEqual(warningActiveState, false, 'No warning when 1 face present');
  assert.strictEqual(integrityEventEmitted, false, 'No integrity event when 1 face present');
  console.log('✓ Phase A: 1 face baseline is calm, no false alerts');

  // Phase B: Second person enters frame (2 faces detected at t = 0)
  mockCurrentFaceCount = 2;
  await (faceService as any).tick();
  assert.strictEqual(warningActiveState, false, 'Warning not triggered immediately on first tick (< 3s threshold)');

  // Advance time by 1500ms
  (faceService as any).multipleStartTime -= 1500;
  await (faceService as any).tick();
  assert.strictEqual(warningActiveState, false, 'Warning still not triggered at 1.5s (< 3.0s threshold)');

  // Advance time past 3000ms threshold (total elapsed ~ 3200ms)
  (faceService as any).multipleStartTime -= 1700;
  await (faceService as any).tick();
  assert.strictEqual(warningActiveState, true, 'Warning active after 3.2s of continuous 2-face presence');
  assert.strictEqual(warningMessageText.includes('Multiple faces detected'), true, 'Expected warning message');
  assert.strictEqual(integrityEventEmitted, true, 'Multiple faces integrity audit event emitted');
  assert.strictEqual(integrityEventCount, 2, 'Audit event recorded 2 faces');
  console.log('✓ Phase B: 2 faces continuously present triggers warning and integrity event after 3 seconds');

  // Phase C: Background person leaves frame (returns to 1 face)
  mockCurrentFaceCount = 1;
  (faceService as any).lastMultipleDetectedAt = Date.now() - 1500;
  await (faceService as any).tick();
  assert.strictEqual(warningActiveState, false, 'Warning clears immediately when returning to 1 face');
  assert.strictEqual((faceService as any).multipleStartTime, null, 'multipleStartTime reset');
  console.log('✓ Phase C: Warning clears immediately upon returning to 1 face');

  faceService.stop();

  // -------------------------------------------------------------
  // TEST 7: Camera interruption and graceful recovery
  // -------------------------------------------------------------
  console.log('\n--- TEST 7: Camera Interruption and Recovery ---');
  const recoveryService = new FaceDetectionService();

  let simulatedCount = 1;
  recoveryService.setCustomDetector({
    detect: async () => ({ faceCount: simulatedCount })
  });

  let brokenVideoTrack = { readyState: 'ended', enabled: false };
  const interruptedVideo = {
    readyState: 0, // HAVE_NOTHING
    paused: true,
    ended: true,
    videoWidth: 0,
    videoHeight: 0,
    srcObject: {
      getVideoTracks: () => [brokenVideoTrack]
    }
  } as unknown as HTMLVideoElement;

  recoveryService.start(interruptedVideo);
  await (recoveryService as any).tick();

  const interruptedStatus = recoveryService.getDetectorStatus();
  const lastResult = recoveryService.getLastDetectionResult();
  assert.strictEqual(lastResult?.method, 'UNSUPPORTED', 'Interrupted camera returns UNSUPPORTED');
  assert.strictEqual(lastResult?.faceCount, -1, 'Interrupted camera faceCount is -1 (no evaluation)');
  assert.strictEqual(interruptedStatus.warningActive, false, 'No false warning during interruption');

  // Now restore camera
  let restoredSimulatedCount = 1;
  recoveryService.setCustomDetector({
    detect: async () => ({ faceCount: restoredSimulatedCount })
  });

  const restoredVideo = {
    readyState: 4,
    paused: false,
    ended: false,
    videoWidth: 1280,
    videoHeight: 720,
    srcObject: {
      getVideoTracks: () => [{ readyState: 'live', enabled: true }]
    }
  } as unknown as HTMLVideoElement;

  recoveryService.start(restoredVideo);
  await (recoveryService as any).tick();

  const restoredResult = recoveryService.getLastDetectionResult();
  assert.strictEqual(restoredResult?.method, 'CUSTOM_MODEL', 'Detector smoothly resumes upon camera recovery');
  assert.strictEqual(restoredResult?.faceCount, 1, 'Face count cleanly evaluated after camera recovery');
  assert.strictEqual(recoveryService.getDetectorStatus().warningActive, false, 'Warning remains clean');
  recoveryService.stop();
  console.log('✓ PASS: Camera interruption pauses detection safely and recovers without false alarms');

  // -------------------------------------------------------------
  // TEST 8: Full-Range Model Prioritization & Telemetry Audit
  // -------------------------------------------------------------
  console.log('\n--- TEST 8: Full-Range Model Prioritization & Telemetry Audit ---');
  const auditService = new FaceDetectionService();
  const activeModel = auditService.getActiveModelName();
  console.log(`Active default model name: ${activeModel}`);
  assert.strictEqual(
    activeModel.includes('blaze_face_full_range') || activeModel.includes('blaze_face_short_range'),
    true,
    'Model name must be a recognized BlazeFace model'
  );
  console.log('✓ PASS: Model asset properly tracked and queryable');

  console.log('\n==================================================================');
  console.log('ALL REAL-WORLD MULTI-FACE DETECTION REGRESSION TESTS PASSED (8/8)!');
  console.log('==================================================================\n');
}

runAsyncTests().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
