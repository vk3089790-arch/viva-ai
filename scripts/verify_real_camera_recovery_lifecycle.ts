import { getServerDatabase } from '../lib/server/db';
import { generateStudentToken } from '../lib/server/auth';
import { questionBank } from '../lib/data/questionBank';
import assert from 'node:assert';

const BASE_URL = 'http://localhost:3000';
const db = getServerDatabase();

async function runLiveVerification() {
  console.log('================================================================');
  console.log('EVIDENCE-BASED VERIFICATION: CAMERA RECOVERY & AUTOMATIC TERMINATION');
  console.log('================================================================\n');

  // -------------------------------------------------------------------------
  // STEP 2 & 5: REAL 20-SECOND CAMERA RECOVERY DEADLINE & TERMINATION
  // -------------------------------------------------------------------------
  console.log('--- STEP 2: Real 20-Second Camera Deadline & Automatic Termination ---');
  const student1 = 'student-test-20s-auto';
  const session1Id = `sess-verif-20s-${Date.now()}`;
  const token1 = generateStudentToken(session1Id, student1);

  // 1. Create Session
  const createRes1 = await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-student-token': token1,
    },
    body: JSON.stringify({
      id: session1Id,
      studentId: student1,
      startTime: Date.now(),
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      cameraRequired: true,
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
      activeQuestion: questionBank[0],
    }),
  });
  assert.strictEqual(createRes1.status, 200, 'Session 1 creation HTTP 200');

  // 2. Camera becomes UNAVAILABLE (interruption)
  const interruptionStartTime = Date.now();
  const devEventPayload = {
    id: `dev-unavail-${interruptionStartTime}`,
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: interruptionStartTime,
    details: 'Camera feed disabled by student or track closed',
  };

  const devRes1 = await fetch(`${BASE_URL}/api/sessions/${session1Id}/device-status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-student-token': token1,
    },
    body: JSON.stringify(devEventPayload),
  });
  assert.strictEqual(devRes1.status, 200, 'Device status HTTP 200');
  const devData1 = await devRes1.json();
  assert.strictEqual(devData1.success, true);

  const persistedDeadline1 = devData1.data?.recoveryDeadline;
  console.log(`[EVIDENCE] Interruption Start Time : ${interruptionStartTime} (${new Date(interruptionStartTime).toISOString()})`);
  console.log(`[EVIDENCE] Persisted Recovery Deadline: ${persistedDeadline1} (${new Date(persistedDeadline1).toISOString()})`);
  console.log(`[EVIDENCE] Deadline Delta           : ${persistedDeadline1 - interruptionStartTime}ms (Target: 20000ms)`);
  assert.ok(persistedDeadline1, 'Recovery deadline must be non-null');
  assert.ok(
    Math.abs(persistedDeadline1 - interruptionStartTime - 20000) <= 2000,
    'Recovery deadline must be exactly ~20 seconds from interruption'
  );

  // 3. Confirm SQLite record immediately after interruption
  const rawDbRow1 = (db as any).db.prepare('SELECT status, current_phase, recovery_deadline, terminated_device FROM sessions WHERE id = ?').get(session1Id);
  console.log(`[EVIDENCE] Immediate DB State       : status=${rawDbRow1.status}, phase=${rawDbRow1.current_phase}, deadline=${rawDbRow1.recovery_deadline}, termDevice=${rawDbRow1.terminated_device}`);
  assert.strictEqual(rawDbRow1.status, 'IN_PROGRESS');
  assert.strictEqual(Number(rawDbRow1.recovery_deadline), persistedDeadline1);
  assert.strictEqual(rawDbRow1.terminated_device, 'camera');

  // 4. Test turn submission during pending recovery window (rejected!)
  const turnPendingRes = await fetch(`${BASE_URL}/api/sessions/${session1Id}/turns`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-student-token': token1,
    },
    body: JSON.stringify({
      id: `turn-pending-${Date.now()}`,
      question: questionBank[0],
      answer: { text: 'Submitting answer while camera is down' },
      timestamp: Date.now(),
      phase: 'WARMUP',
    }),
  });
  const turnPendingJson = await turnPendingRes.json();
  console.log(`[EVIDENCE] Turn during recovery rejected: status=${turnPendingRes.status}, error=${turnPendingJson.error}`);
  assert.strictEqual(turnPendingRes.status, 400, 'Turn rejected during recovery window');
  assert.ok(turnPendingJson.error?.includes('pending'), 'Error cites pending recovery');

  // 5. Wait for the 20-second deadline to expire
  console.log('[EVIDENCE] Waiting 21 seconds for real wall-clock deadline expiration...');
  await new Promise(resolve => setTimeout(resolve, 21500));
  const terminationObservedTime = Date.now();
  console.log(`[EVIDENCE] Post-Deadline Time       : ${terminationObservedTime} (${new Date(terminationObservedTime).toISOString()})`);

  // 6. Query GET /api/sessions/[id] to observe authoritative server evaluation
  const getSessRes1 = await fetch(`${BASE_URL}/api/sessions/${session1Id}`, {
    headers: { 'x-student-token': token1 },
  });
  assert.strictEqual(getSessRes1.status, 200);
  const getSessData1 = await getSessRes1.json();
  const sessionAfterExpiry = getSessData1.data || getSessData1.session;

  console.log(`[EVIDENCE] Post-Expiry Session Status: ${sessionAfterExpiry.status}`);
  console.log(`[EVIDENCE] Post-Expiry Phase         : ${sessionAfterExpiry.currentPhase}`);
  console.log(`[EVIDENCE] Post-Expiry Deadline      : ${sessionAfterExpiry.recoveryDeadline}`);
  console.log(`[EVIDENCE] Post-Expiry Reason        : ${sessionAfterExpiry.terminationReason}`);
  console.log(`[EVIDENCE] Post-Expiry Mandatory Rev : ${sessionAfterExpiry.mandatoryReview}`);

  assert.strictEqual(sessionAfterExpiry.status, 'TERMINATED', 'Status must be TERMINATED');
  assert.strictEqual(sessionAfterExpiry.currentPhase, 'COMPLETE', 'Phase must be COMPLETE');
  assert.strictEqual(sessionAfterExpiry.recoveryDeadline, null, 'Recovery deadline is null');
  assert.strictEqual(sessionAfterExpiry.mandatoryReview, true, 'Mandatory review is true');
  assert.ok(sessionAfterExpiry.terminationReason?.includes('20 continuous seconds'), 'Termination reason cites 20 seconds');

  // 7. Verify persistent database record
  const postDbRow1 = (db as any).db.prepare('SELECT status, current_phase, recovery_deadline, termination_reason, mandatory_review, enforcement_stage FROM sessions WHERE id = ?').get(session1Id);
  console.log(`[EVIDENCE] Database Record after Expiry: status=${postDbRow1.status}, phase=${postDbRow1.current_phase}, deadline=${postDbRow1.recovery_deadline}, mandatory_review=${postDbRow1.mandatory_review}, stage=${postDbRow1.enforcement_stage}`);
  assert.strictEqual(postDbRow1.status, 'TERMINATED');
  assert.strictEqual(postDbRow1.current_phase, 'COMPLETE');
  assert.strictEqual(postDbRow1.recovery_deadline, null);
  assert.strictEqual(postDbRow1.mandatory_review, 1);
  assert.strictEqual(postDbRow1.enforcement_stage, 'TERMINATED');

  // 8. Verify subsequent submission is rejected
  const postTurnRes = await fetch(`${BASE_URL}/api/sessions/${session1Id}/turns`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-student-token': token1,
    },
    body: JSON.stringify({
      id: `turn-post-term-${Date.now()}`,
      question: questionBank[0],
      answer: { text: 'Submitting turn after session is terminated' },
      timestamp: Date.now(),
      phase: 'WARMUP',
    }),
  });
  const postTurnJson = await postTurnRes.json();
  console.log(`[EVIDENCE] Post-termination Turn rejection: status=${postTurnRes.status}, error=${postTurnJson.error}`);
  assert.strictEqual(postTurnRes.status, 400, 'Submissions rejected after termination');
  assert.ok(postTurnJson.error?.includes('terminated'));

  // 9. Verify session resumption is rejected
  const resumeRes = await fetch(`${BASE_URL}/api/sessions/active?studentId=${student1}`, {
    headers: { 'x-student-token': token1 },
  });
  const resumeJson = await resumeRes.json();
  const resumedSess = resumeJson.data !== undefined ? resumeJson.data : resumeJson.session;
  console.log(`[EVIDENCE] Resume active session check: activeSession=${resumedSess}`);
  assert.strictEqual(resumedSess, null, 'Active query must return null for terminated session');
  console.log('✓ PASS: Step 2 & 5 — Real 20-second automatic termination verified with full evidence.\n');

  // -------------------------------------------------------------------------
  // STEP 3: RECOVERY BEFORE DEADLINE EXPIRATION
  // -------------------------------------------------------------------------
  console.log('--- STEP 3: Camera Recovery Before Deadline (<20s) ---');
  const student2 = 'student-test-recovery-success';
  const session2Id = `sess-verif-recov-${Date.now()}`;
  const token2 = generateStudentToken(session2Id, student2);

  await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token2 },
    body: JSON.stringify({
      id: session2Id,
      studentId: student2,
      startTime: Date.now(),
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      cameraRequired: true,
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
      activeQuestion: questionBank[0],
    }),
  });

  // Interruption
  const t0 = Date.now();
  await fetch(`${BASE_URL}/api/sessions/${session2Id}/device-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token2 },
    body: JSON.stringify({
      id: `dev-unavail-recov-${t0}`,
      device: 'camera',
      status: 'UNAVAILABLE',
      reason: 'TRACK_DISABLED',
      timestamp: t0,
    }),
  });

  // Wait 3 seconds (well before 20s)
  await new Promise(r => setTimeout(r, 3000));

  // Routine session update in between must NOT erase or shift deadline
  const midDb = (db as any).db.prepare('SELECT recovery_deadline FROM sessions WHERE id = ?').get(session2Id);
  const midDeadline = Number(midDb.recovery_deadline);
  assert.ok(midDeadline > 0, 'Active recovery deadline present');

  await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token2 },
    body: JSON.stringify({
      id: session2Id,
      studentId: student2,
      startTime: t0,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      cameraRequired: true,
    }),
  });
  const afterSaveDb = (db as any).db.prepare('SELECT recovery_deadline FROM sessions WHERE id = ?').get(session2Id);
  console.log(`[EVIDENCE] Recovery deadline preserved across routine autosaves: before=${midDeadline}, after=${afterSaveDb.recovery_deadline}`);
  assert.strictEqual(Number(afterSaveDb.recovery_deadline), midDeadline, 'Autosave must not clobber recovery deadline');

  // Candidate restores camera
  const tRestored = Date.now();
  const restoreRes = await fetch(`${BASE_URL}/api/sessions/${session2Id}/device-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token2 },
    body: JSON.stringify({
      id: `dev-restored-${tRestored}`,
      device: 'camera',
      status: 'RESTORED',
      reason: 'USER_RESTORED',
      timestamp: tRestored,
    }),
  });
  const restoreJson = await restoreRes.json();
  console.log(`[EVIDENCE] Recovery cleared in response: recoveryDeadline=${restoreJson.data?.recoveryDeadline}`);
  assert.strictEqual(restoreJson.data?.recoveryDeadline, null, 'Recovery deadline cleared');

  // Verify DB state
  const recoveredDb = (db as any).db.prepare('SELECT status, recovery_deadline FROM sessions WHERE id = ?').get(session2Id);
  console.log(`[EVIDENCE] DB state after camera restored: status=${recoveredDb.status}, deadline=${recoveredDb.recovery_deadline}`);
  assert.strictEqual(recoveredDb.status, 'IN_PROGRESS', 'Session continues IN_PROGRESS');
  assert.strictEqual(recoveredDb.recovery_deadline, null, 'Recovery deadline is null');

  // Answer submission can now proceed
  const turnRecovRes = await fetch(`${BASE_URL}/api/sessions/${session2Id}/turns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token2 },
    body: JSON.stringify({
      id: `turn-recov-${Date.now()}`,
      question: questionBank[0],
      answer: { text: 'Answer submitted successfully after camera restoration.' },
      timestamp: Date.now(),
      phase: 'WARMUP',
    }),
  });
  assert.strictEqual(turnRecovRes.status, 200, 'Turn accepted after restoration');
  console.log('✓ PASS: Step 3 — Recovery before deadline clears recovery window and allows continuation.\n');

  // -------------------------------------------------------------------------
  // STEP 4: BACKGROUNDING & REFRESH SCENARIOS
  // -------------------------------------------------------------------------
  console.log('--- STEP 4: Backgrounding & Page Refresh Scenarios ---');
  const student3 = 'student-test-tab-refresh';
  const session3Id = `sess-verif-refresh-${Date.now()}`;
  const token3 = generateStudentToken(session3Id, student3);

  await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token3 },
    body: JSON.stringify({
      id: session3Id,
      studentId: student3,
      startTime: Date.now(),
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      cameraRequired: true,
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
      activeQuestion: questionBank[0],
    }),
  });

  // Start recovery deadline
  const tRefresh0 = Date.now();
  await fetch(`${BASE_URL}/api/sessions/${session3Id}/device-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': token3 },
    body: JSON.stringify({
      id: `dev-unavail-tab-${tRefresh0}`,
      device: 'camera',
      status: 'UNAVAILABLE',
      reason: 'HARDWARE_DISCONNECTED',
      timestamp: tRefresh0,
    }),
  });

  // Simulate refresh at 5 seconds: client re-fetches session from server
  const refreshGet1 = await fetch(`${BASE_URL}/api/sessions/${session3Id}`, {
    headers: { 'x-student-token': token3 },
  });
  const refreshJson1 = await refreshGet1.json();
  const refreshSess1 = refreshJson1.data || refreshJson1.session;
  console.log(`[EVIDENCE] Refresh at 5s preserves active deadline: deadline=${refreshSess1?.recoveryDeadline}`);
  assert.ok(refreshSess1?.recoveryDeadline, 'Deadline must persist across page refresh');
  assert.strictEqual(refreshSess1?.status, 'IN_PROGRESS', 'Session still in progress');

  // Simulate backgrounding > 20s: fast-forward deadline deterministically to verify immediate catch-up
  const expiredTime = Date.now() - 5000;
  (db as any).db.prepare('UPDATE sessions SET recovery_deadline = ? WHERE id = ?').run(expiredTime, session3Id);

  // Tab returns to foreground: re-queries active session
  const returnToTabRes = await fetch(`${BASE_URL}/api/sessions/${session3Id}`, {
    headers: { 'x-student-token': token3 },
  });
  const returnJson = await returnToTabRes.json();
  const returnSess = returnJson.data || returnJson.session;
  console.log(`[EVIDENCE] Returning to tab enforces expired deadline immediately: status=${returnSess?.status}`);
  assert.strictEqual(returnSess?.status, 'TERMINATED');
  assert.strictEqual(returnSess?.currentPhase, 'COMPLETE');
  console.log('✓ PASS: Step 4 — Background tab and page refresh scenarios verified.\n');

  // -------------------------------------------------------------------------
  // STEP 6: POLICY & FAIRNESS VERIFICATION
  // -------------------------------------------------------------------------
  console.log('--- STEP 6: Policy & Fairness Verification ---');

  // Scenario A: Permitted Audio-only viva (cameraRequired = false)
  const audioStudent = 'student-audio-only';
  const audioSessionId = `sess-verif-audio-${Date.now()}`;
  const audioToken = generateStudentToken(audioSessionId, audioStudent);

  await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': audioToken },
    body: JSON.stringify({
      id: audioSessionId,
      studentId: audioStudent,
      startTime: Date.now(),
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      cameraRequired: false, // explicitly audio-only!
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
      activeQuestion: questionBank[0],
    }),
  });

  const audioDevRes = await fetch(`${BASE_URL}/api/sessions/${audioSessionId}/device-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': audioToken },
    body: JSON.stringify({
      id: `dev-audio-cam-off-${Date.now()}`,
      device: 'camera',
      status: 'UNAVAILABLE',
      reason: 'TRACK_DISABLED',
      timestamp: Date.now(),
    }),
  });
  const audioDevJson = await audioDevRes.json();
  console.log(`[EVIDENCE] Audio-only session camera unavailable: recoveryDeadline=${audioDevJson.data?.recoveryDeadline}`);
  assert.strictEqual(audioDevJson.data?.recoveryDeadline, null, 'Audio-only session must not set camera recovery deadline');

  const audioDbRow = (db as any).db.prepare('SELECT status, recovery_deadline FROM sessions WHERE id = ?').get(audioSessionId);
  assert.strictEqual(audioDbRow.status, 'IN_PROGRESS');
  assert.strictEqual(audioDbRow.recovery_deadline, null);
  console.log('✓ PASS: Permitted audio-only session is not terminated by camera absence.');

  // Scenario B: Harmless face-detection fluctuation (FACE_NOT_DETECTED)
  const faceStudent = 'student-face-glitch';
  const faceSessionId = `sess-verif-face-${Date.now()}`;
  const faceToken = generateStudentToken(faceSessionId, faceStudent);

  await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': faceToken },
    body: JSON.stringify({
      id: faceSessionId,
      studentId: faceStudent,
      startTime: Date.now(),
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      cameraRequired: true,
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
      activeQuestion: questionBank[0],
    }),
  });

  const faceEvtRes = await fetch(`${BASE_URL}/api/sessions/${faceSessionId}/integrity-events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': faceToken },
    body: JSON.stringify({
      id: `evt-face-glitch-${Date.now()}`,
      category: 'FACE_NOT_DETECTED',
      severity: 'LOW',
      description: 'Transient face absence fluctuation',
      timestamp: Date.now(),
    }),
  });
  assert.strictEqual(faceEvtRes.status, 200);

  const faceDbRow = (db as any).db.prepare('SELECT status, recovery_deadline FROM sessions WHERE id = ?').get(faceSessionId);
  console.log(`[EVIDENCE] Transient face absence event recorded: status=${faceDbRow.status}, deadline=${faceDbRow.recovery_deadline}`);
  assert.strictEqual(faceDbRow.status, 'IN_PROGRESS');
  assert.strictEqual(faceDbRow.recovery_deadline, null, 'Face fluctuation must NOT start hardware recovery deadline');
  console.log('✓ PASS: Face fluctuation does not trigger device failure termination.');

  // Scenario C: Earned marks preserved and subject to faculty review
  const marksStudent = 'student-marks-preservation';
  const marksSessionId = `sess-verif-marks-${Date.now()}`;
  const marksToken = generateStudentToken(marksSessionId, marksStudent);

  await fetch(`${BASE_URL}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': marksToken },
    body: JSON.stringify({
      id: marksSessionId,
      studentId: marksStudent,
      startTime: Date.now() - 300000,
      status: 'IN_PROGRESS',
      currentPhase: 'TECHNICAL',
      cameraRequired: true,
      score: {
        totalScore: 78,
        conceptualUnderstanding: { score: 4.0, weight: 0.35, feedback: 'Strong fundamentals' },
        problemSolving: { score: 3.8, weight: 0.30, feedback: 'Good logic' },
        communicationClarity: { score: 4.2, weight: 0.20, feedback: 'Clear articulation' },
        practicalApplication: { score: 3.5, weight: 0.15, feedback: 'Working examples' },
        plagiarismPenalty: 0,
        flags: [],
      },
      turns: [
        {
          id: `turn-1-${Date.now()}`,
          question: questionBank[0],
          answer: { text: 'Detailed technical explanation' },
          timestamp: Date.now() - 250000,
          phase: 'TECHNICAL',
        },
      ],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
    }),
  });

  // Terminate due to device failure
  await fetch(`${BASE_URL}/api/sessions/${marksSessionId}/terminate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-student-token': marksToken },
    body: JSON.stringify({
      reason: 'Continuous 20-second recovery window elapsed without camera restoration.',
      device: 'camera',
    }),
  });

  const termMarksSess = db.getSession(marksSessionId);
  console.log(`[EVIDENCE] Terminated session preserved marks: score=${termMarksSess?.score?.totalScore}, turns=${termMarksSess?.turns.length}, mandatoryReview=${termMarksSess?.mandatoryReview}`);
  assert.strictEqual(termMarksSess?.score?.totalScore, 78, 'Rubric marks must not be wiped out');
  assert.strictEqual(termMarksSess?.turns.length, 1, 'Turns must be preserved');
  assert.strictEqual(termMarksSess?.mandatoryReview, true, 'Flagged for faculty review');

  // Faculty can review and finalize
  const facDecRes = await fetch(`${BASE_URL}/api/sessions/${marksSessionId}/faculty-decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-faculty-key': 'faculty-evaluator-demo-key',
    },
    body: JSON.stringify({
      decision: 'MAINTAIN_ORIGINAL',
      comment: 'Reviewed technical answers before camera failure; marks affirmed with warning.',
      reviewerId: 'faculty-evaluator-01',
      timestamp: Date.now(),
    }),
  });
  assert.strictEqual(facDecRes.status, 200, 'Faculty decision recorded successfully');
  const finalReviewed = db.getSession(marksSessionId);
  console.log(`[EVIDENCE] Faculty decision recorded on terminated session: decision=${finalReviewed?.facultyDecision?.decision}`);
  assert.strictEqual(finalReviewed?.facultyDecision?.decision, 'MAINTAIN_ORIGINAL');
  console.log('✓ PASS: Terminated session marks preserved and faculty review workflow functional.\n');

  console.log('================================================================');
  console.log('🎉 ALL EVIDENCE-BASED VERIFICATION CHECKS PASSED SUCCESSFULLY!');
  console.log('================================================================');
}

runLiveVerification().catch(err => {
  console.error('Verification failed:', err);
  process.exit(1);
});
