import assert from 'node:assert';
import {
  clusterFaceDetections,
  isDuplicateFaceDetection,
  FaceDetectionService,
} from './lib/services/faceDetectionService';

console.log('==================================================================');
console.log('RUNNING DISTANT BACKGROUND FACE DETECTION & NMS REGRESSION TEST');
console.log('==================================================================\n');

// 1. Student in foreground with friend in background
console.log('--- TEST 1: Distant Background Face Behind Student ---');
const foregroundStudent = {
  score: 0.94,
  box: { originX: 160, originY: 80, width: 320, height: 350 }, // Area: 112,000
};

const backgroundFriend = {
  score: 0.45, // Distant / lower lighting confidence (above 0.40 threshold)
  box: { originX: 340, originY: 90, width: 45, height: 50 }, // Area: 2,250 (areaRatio = ~50)
};

// Check duplicate detection
const isDup = isDuplicateFaceDetection(foregroundStudent.box, backgroundFriend.box);
assert.strictEqual(isDup, false, 'Distant background face must NOT be flagged as duplicate of foreground student');
console.log('✓ PASS: Distant background face is correctly identified as distinct');

// Check clustering
const clustered = clusterFaceDetections([foregroundStudent, backgroundFriend]);
assert.strictEqual(clustered.length, 2, 'Clustering must preserve both foreground student and background friend');
assert.strictEqual(clustered[0].score, 0.94, 'Student face is candidate 0');
assert.strictEqual(clustered[1].score, 0.45, 'Distant friend face is candidate 1');
console.log('✓ PASS: Both faces preserved in clustered output (count = 2)');

// 2. Multi-scale anchors for SAME face (scale ratio < 2.5) must still be collapsed
console.log('\n--- TEST 2: True Multi-Scale Anchor Deduplication ---');
const anchorPrimary = {
  score: 0.89,
  box: { originX: 200, originY: 100, width: 220, height: 230 },
};

const anchorSecondary = {
  score: 0.72,
  box: { originX: 206, originY: 104, width: 212, height: 222 }, // High IoU, similar scale
};

const isAnchorDup = isDuplicateFaceDetection(anchorPrimary.box, anchorSecondary.box);
assert.strictEqual(isAnchorDup, true, 'True duplicate multi-scale anchor must be detected as duplicate');

const clusteredAnchors = clusterFaceDetections([anchorPrimary, anchorSecondary]);
assert.strictEqual(clusteredAnchors.length, 1, 'Duplicate anchors must collapse to 1 distinct face');
assert.strictEqual(clusteredAnchors[0].score, 0.89, 'Highest confidence anchor retained');
console.log('✓ PASS: True duplicate anchors collapsed to 1 distinct face');

// 3. Small distant face detection (18x18 pixels)
console.log('\n--- TEST 3: Small Distant Face Dimension Acceptance ---');
const distantDetections = [
  { score: 0.35, box: { originX: 400, originY: 120, width: 18, height: 20 } },
];
const clusteredSmall = clusterFaceDetections(distantDetections);
assert.strictEqual(clusteredSmall.length, 1, 'Small distant face (18x20px) is accepted');
console.log('✓ PASS: Small distant face (18x20px) accepted');

console.log('\n==================================================================');
console.log('ALL DISTANT BACKGROUND FACE DETECTION REGRESSION TESTS PASSED!');
console.log('==================================================================');
