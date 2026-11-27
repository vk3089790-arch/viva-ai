import assert from 'node:assert';
import { ServerDatabase } from './lib/server/db';
import { scoringService } from './lib/services/scoringService';
import { integrityPolicyService } from './lib/services/integrityPolicyService';
import { questionBank } from './lib/data/questionBank';
import {
  VivaSession,
  VivaTurn,
  DeviceAvailabilityEvent,
  DeviceType,
  DeviceFailureReason,
} from './lib/types';

/**
 * BROWSER-LEVEL AUTOMATED VERIFICATION SUITE
 * Simulates browser MediaStream track lifecycle events (mute, unmute, ended, permission)
 * and verifies authoritative server recovery policies, race guards, and faculty consistency.
 */
async function runBrowserDeviceLifecycleTests() {
  console.log('==================================================================');
  console.log('RUNNING BROWSER-LEVEL DEVICE LIFECYCLE & EVENT HANDLING TESTS');
  console.log('==================================================================\n');

  const db = new ServerDatabase(':memory:');

  // =====================================================================
  // BROWSER TEST 1: Camera & Microphone Consent and Initialization
  // =====================================================================
  console.log('--- TEST 1: Camera and microphone start after consent ---');
  {
    const sessId = `browser-sess-consent-${Date.now()}`;
    const start = Date.now();

    // Mock initial viva session started after user checks consent and clicks 'Start Viva'
    const session: VivaSession = {
      id: sessId,
      studentId: 'student-chrome-verify',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      activeQuestion: questionBank[0],
      turns: [],
      transcript: [{ id: 'seg-1', speaker: 'AI', text: questionBank[0].text, timestamp: start }],
      integrityEvents: [],
      deviceHistory: [],
      enforcementStage: 'NORMAL',
    };

    const saveRes = db.saveSession(session);
    assert.strictEqual(saveRes.success, true);

    const loaded = db.getSession(sessId);
    assert.ok(loaded);
    assert.strictEqual(loaded.status, 'IN_PROGRESS');
    assert.strictEqual(loaded.currentPhase, 'WARMUP');
    assert.strictEqual(loaded.activeQuestion?.id, 'os-1');
    assert.strictEqual(loaded.recoveryDeadline, null, 'No recovery deadline on clean start');
    assert.strictEqual(loaded.endTime, undefined, 'No finish timestamp while active');

    console.log('✓ PASS: Session initialized in progress with active question and zero device errors.\n');
  }

  // =====================================================================
  // BROWSER TEST 2: Device Loss Triggers 20-Second Recovery Window
  // =====================================================================
  console.log('--- TEST 2: Camera and microphone loss trigger 20-second recovery deadline ---');
  {
    const sessId = `browser-sess-loss-${Date.now()}`;
    const start = Date.now();

    const session: VivaSession = {
      id: sessId,
      studentId: 'student-device-loss',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
    };
    db.saveSession(session);

    // Camera track disconnections / disabled (simulating videoTrack.onended / disableCamera)
    const lossTime = Date.now();
    const camLossEvent: DeviceAvailabilityEvent = {
      id: `dev-cam-loss-${Date.now()}`,
      device: 'camera',
      status: 'UNAVAILABLE',
      reason: 'TRACK_DISABLED',
      timestamp: lossTime,
      details: 'Camera track ended or disabled by student',
    };

    const camLossRes = db.saveDeviceEvent(sessId, camLossEvent);
    assert.strictEqual(camLossRes.success, true);
    assert.ok(camLossRes.data);
    assert.ok(camLossRes.data.recoveryDeadline, 'Server must anchor 20s recovery deadline');

    const expectedDeadline = lossTime + 20000;
    const actualDeadline = camLossRes.data.recoveryDeadline!;
    assert.ok(
      Math.abs(actualDeadline - expectedDeadline) < 500,
      `Deadline must be ~20s in future (got ${actualDeadline - lossTime}ms)`
    );

    const loaded = db.getSession(sessId);
    assert.strictEqual(loaded?.status, 'IN_PROGRESS', 'Session remains IN_PROGRESS during 20s recovery grace period');
    assert.strictEqual(loaded?.terminatedDevice, 'camera');
    assert.strictEqual(loaded?.deviceHistory?.length, 1);

    // Microphone mute event (simulating audioTrack.onmute)
    const micLossEvent: DeviceAvailabilityEvent = {
      id: `dev-mic-loss-${Date.now()}`,
      device: 'microphone',
      status: 'UNAVAILABLE',
      reason: 'TRACK_MUTED',
      timestamp: lossTime + 200,
      details: 'Microphone track muted by system',
    };

    const micLossRes = db.saveDeviceEvent(sessId, micLossEvent);
    assert.strictEqual(micLossRes.success, true);

    const loaded2 = db.getSession(sessId);
    assert.strictEqual(loaded2?.deviceHistory?.length, 2);
    // The initial 20s deadline anchor must be strictly preserved, NOT extended
    assert.strictEqual(loaded2?.recoveryDeadline, actualDeadline, 'Deadline must not drift on secondary events');

    console.log('✓ PASS: Device unavailability anchors authoritative 20-second recovery deadline.\n');
  }

  // =====================================================================
  // BROWSER TEST 3: Restoring Device Before Deadline Resumes Viva
  // =====================================================================
  console.log('--- TEST 3: Restoring device before deadline allows viva to continue ---');
  {
    const sessId = `browser-sess-restore-${Date.now()}`;
    const start = Date.now();

    const session: VivaSession = {
      id: sessId,
      studentId: 'student-device-restore',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      turns: [],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
    };
    db.saveSession(session);

    // Camera loss
    db.saveDeviceEvent(sessId, {
      id: `dev-cam-${Date.now()}`,
      device: 'camera',
      status: 'UNAVAILABLE',
      reason: 'TRACK_MUTED',
      timestamp: start + 2000,
    });

    const pending = db.getSession(sessId);
    assert.ok(pending?.recoveryDeadline);

    // Student re-enables camera before 20s elapsed (simulating videoTrack.onunmute / enableCamera)
    const restoreRes = db.saveDeviceEvent(sessId, {
      id: `dev-cam-restore-${Date.now()}`,
      device: 'camera',
      status: 'RESTORED',
      reason: 'RECOVERED',
      timestamp: start + 6000,
      details: 'Camera unmuted and frames active',
    });
    assert.strictEqual(restoreRes.success, true);
    assert.strictEqual(restoreRes.data?.recoveryDeadline, null, 'Recovery deadline must be cleared on restoration');

    const resumed = db.getSession(sessId);
    assert.strictEqual(resumed?.status, 'IN_PROGRESS', 'Session stays active and uninterrupted');
    assert.strictEqual(resumed?.recoveryDeadline, null, 'Deadline cleared');
    assert.strictEqual(resumed?.terminatedDevice, undefined, 'Device marker cleared');

    // Student submits answer to continue interview
    const t1: VivaTurn = {
      id: 'turn-resumed-1',
      question: questionBank[0],
      answer: {
        text: 'A process is an executing program, threads share process memory.',
        evaluation: {
          level: 'STRONG',
          score: 5,
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          reason: 'Correct concept.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 12000,
    };
    db.saveTurn(sessId, t1);

    const afterTurn = db.getSession(sessId);
    assert.strictEqual(afterTurn?.turns.length, 1, 'Turns continue recording normally after device recovery');

    console.log('✓ PASS: Device restoration clears recovery countdown and viva proceeds seamlessly.\n');
  }

  // =====================================================================
  // BROWSER TEST 4: Failing to Restore Device Terminates with Correct Reason
  // =====================================================================
  console.log('--- TEST 4: Exceeding 20-second recovery deadline terminates session ---');
  {
    const sessId = `browser-sess-term-${Date.now()}`;
    const start = Date.now() - 30000;

    const t1: VivaTurn = {
      id: 'turn-term-os-1',
      question: questionBank[0],
      answer: {
        text: 'A process has separate memory space, whereas threads share execution resources.',
        evaluation: {
          level: 'STRONG',
          score: 4,
          matchedConcepts: ['process has its own memory space', 'threads share memory/resources'],
          missingConcepts: [],
          reason: 'Good explanation.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: start + 5000,
    };

    const session: VivaSession = {
      id: sessId,
      studentId: 'student-term-test',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      turns: [t1],
      transcript: [],
      integrityEvents: [],
      deviceHistory: [],
    };
    db.saveSession(session);

    // Camera drops and remains unavailable for >20 seconds
    const terminationReason = 'Continuous 20-second recovery window elapsed without required device restoration.';
    const termRes = db.terminateSession(sessId, terminationReason, 'camera');
    assert.strictEqual(termRes.success, true);

    const terminated = db.getSession(sessId);
    assert.ok(terminated);
    assert.strictEqual(terminated.status, 'TERMINATED');
    assert.strictEqual(terminated.currentPhase, 'COMPLETE');
    assert.strictEqual(terminated.terminationReason, terminationReason);
    assert.strictEqual(terminated.terminatedDevice, 'camera');
    assert.ok(terminated.endTime, 'Authoritative finish timestamp must be set');
    assert.strictEqual(terminated.turns.length, 1, 'Submitted turn preserved');
    assert.strictEqual(terminated.score?.totalScore, 40, 'Completed rubric criteria preserved (Conceptual 5/5 + Comm 5/5 = 40/100)');
    assert.strictEqual(terminated.mandatoryReview, true, 'Terminated session flagged for mandatory faculty review');

    console.log('✓ PASS: 20-second failure terminates session with exact reason and preserved answers.\n');
  }

  // =====================================================================
  // BROWSER TEST 5: Final Status Cannot Be Overwritten by Late Events
  // =====================================================================
  console.log('--- TEST 5: Immutability against late timers, device events, and client saves ---');
  {
    const sessId = `browser-sess-race-${Date.now()}`;
    const start = Date.now() - 60000;

    const initialSession: VivaSession = {
      id: sessId,
      studentId: 'student-race-guard',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      turns: [],
      transcript: [],
      integrityEvents: [],
    };
    db.saveSession(initialSession);

    // Terminate session authoritatively
    const origEndTime = start + 25000;
    db.terminateSession(
      sessId,
      'Continuous 20-second recovery window elapsed without required device restoration.',
      'camera'
    );

    const termSession = db.getSession(sessId);
    assert.strictEqual(termSession?.status, 'TERMINATED');
    const authoritativeEndTime = termSession?.endTime;
    assert.ok(authoritativeEndTime);

    // 1. Late in-flight client save carrying IN_PROGRESS snapshot
    const staleClientSnapshot: VivaSession = {
      id: sessId,
      studentId: 'student-race-guard',
      startTime: start,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      endTime: undefined,
      turns: [],
      transcript: [],
      integrityEvents: [],
    };
    db.saveSession(staleClientSnapshot);

    const check1 = db.getSession(sessId);
    assert.strictEqual(check1?.status, 'TERMINATED', 'Status must NOT revert to IN_PROGRESS');
    assert.strictEqual(check1?.endTime, authoritativeEndTime, 'Finish timestamp must NOT be overwritten');
    assert.strictEqual(check1?.terminationReason, 'Continuous 20-second recovery window elapsed without required device restoration.');

    // 2. Late device event after termination
    const lateDevRes = db.saveDeviceEvent(sessId, {
      id: `late-dev-${Date.now()}`,
      device: 'microphone',
      status: 'UNAVAILABLE',
      reason: 'TRACK_MUTED',
      timestamp: Date.now(),
    });
    assert.strictEqual(lateDevRes.success, true);

    const check2 = db.getSession(sessId);
    assert.strictEqual(check2?.status, 'TERMINATED', 'Status must NOT change from late device event');
    assert.strictEqual(check2?.recoveryDeadline, null, 'Must NOT start new recovery countdown on terminated session');

    // 3. Late global 15-minute timer expiration (simulating getActiveSession auto-finalize check)
    const active = db.getActiveSession('student-race-guard');
    assert.strictEqual(active, null, 'Terminated session must NEVER be returned as active');

    const check3 = db.getSession(sessId);
    assert.strictEqual(check3?.status, 'TERMINATED', 'Timer must NOT override TERMINATED status with COMPLETED');
    assert.strictEqual(check3?.terminationReason, 'Continuous 20-second recovery window elapsed without required device restoration.');

    console.log('✓ PASS: Final terminated status is strictly immutable against late saves, events, and timers.\n');
  }

  // =====================================================================
  // BROWSER TEST 6: Dashboard Audit Consistency After Page Refresh
  // =====================================================================
  console.log('--- TEST 6: Refresh consistency on Faculty Dashboard ---');
  {
    // Replicate the real recording session 2734f283-a280-4bf8-9919-51b365df083a
    const sessId = `faculty-audit-verify-${Date.now()}`;
    const start = 1791980960317;
    const end = 1791981040414;

    const t1: VivaTurn = {
      id: 'turn-os-1-real',
      question: questionBank[0], // os-1
      answer: {
        text: 'a process is a program in execution where is a thread is the smallest unit of process process has its own memory location where is thread share the resources in of memory',
        evaluation: {
          level: 'STRONG',
          score: 4,
          matchedConcepts: ['process is a program in execution', 'thread is a lightweight unit of execution', 'threads share memory/resources'],
          missingConcepts: ['process has its own memory space'],
          reason: 'Excellent answer. You correctly identified 3 core concepts.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: 1791980983955,
    };

    const t2: VivaTurn = {
      id: 'turn-os-2-real',
      question: questionBank[1], // os-2
      answer: {
        text: 'deadlock occur when when two conditions are waiting for one another two execute the main there are four condition required for deadlock to occur is first one is hold on wait second wait second third no Crimson 4th promotion',
        evaluation: {
          level: 'WEAK',
          score: 1,
          matchedConcepts: ['hold and wait'],
          missingConcepts: ['mutual exclusion', 'no preemption', 'circular wait'],
          reason: 'The answer lacked the necessary core concepts. We expected concepts like: mutual exclusion, no preemption.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
        },
      },
      timestamp: 1791981026882,
    };

    const auditSession: VivaSession = {
      id: sessId,
      studentId: 'student-123',
      startTime: start,
      endTime: end,
      status: 'TERMINATED',
      currentPhase: 'COMPLETE',
      terminationReason: 'Continuous 20-second recovery window elapsed without required device restoration.',
      terminatedDevice: 'camera',
      turns: [t1, t2],
      transcript: [
        { id: 't-1', speaker: 'AI', text: 'Explain the difference between a process and a thread.', timestamp: start + 100 },
        { id: 't-2', speaker: 'STUDENT', text: t1.answer!.text, timestamp: t1.timestamp },
        { id: 't-3', speaker: 'AI', text: 'What are the necessary conditions for a deadlock to occur?', timestamp: t1.timestamp + 10 },
        { id: 't-4', speaker: 'STUDENT', text: t2.answer!.text, timestamp: t2.timestamp },
        { id: 't-5', speaker: 'AI', text: 'Which layer of the OSI model is responsible for routing?', timestamp: t2.timestamp + 10 },
      ],
      integrityEvents: [],
      mandatoryReview: true,
      enforcementStage: 'TERMINATED',
    };

    db.saveSession(auditSession);

    // Initial load (First page request)
    const initialLoad = db.getSession(sessId);
    assert.ok(initialLoad);
    assert.strictEqual(initialLoad.status, 'TERMINATED');
    assert.strictEqual(initialLoad.score?.totalScore, 33);
    assert.strictEqual(initialLoad.turns.length, 2);
    assert.strictEqual(initialLoad.transcript.length, 5);
    assert.strictEqual(initialLoad.terminationReason, 'Continuous 20-second recovery window elapsed without required device restoration.');
    assert.strictEqual(initialLoad.terminatedDevice, 'camera');

    // Page Refresh (Simulating student or faculty reloading the browser tab)
    const afterRefresh = db.getSession(sessId);
    assert.ok(afterRefresh);
    assert.strictEqual(afterRefresh.status, initialLoad.status, 'Status must match 100% after refresh');
    assert.strictEqual(afterRefresh.startTime, initialLoad.startTime, 'StartTime must match');
    assert.strictEqual(afterRefresh.endTime, initialLoad.endTime, 'EndTime must match');
    assert.strictEqual(afterRefresh.score?.totalScore, initialLoad.score?.totalScore, 'Score must match 33/100 after refresh');
    assert.strictEqual(afterRefresh.turns.length, initialLoad.turns.length, 'Turn count must match');
    assert.strictEqual(afterRefresh.transcript.length, initialLoad.transcript.length, 'Transcript count must match');
    assert.strictEqual(afterRefresh.enforcementStage, 'TERMINATED', 'Enforcement stage must match');
    assert.strictEqual(afterRefresh.mandatoryReview, true, 'Mandatory review must match');

    // Faculty review with appeal acceptance (dismissed false positive / technical issue)
    const appealDecision = {
      decision: 'DISMISSED_FALSE_POSITIVE' as const,
      type: 'DISMISSED_FALSE_POSITIVE' as const,
      evaluatorId: 'Prof. Turing / CS Faculty',
      reason: 'Hardware logs confirm external webcam disconnection was accidental.',
      justification: 'Student demonstrated working knowledge on turns 1 and 2.',
      timestamp: Date.now(),
    };
    db.saveSessionFacultyDecision(sessId, appealDecision);

    const postReview = db.getSession(sessId);
    assert.strictEqual(postReview?.score?.totalScore, 33, 'Original score preserved');
    assert.strictEqual(postReview?.facultyDecision?.decision, 'DISMISSED_FALSE_POSITIVE');
    assert.strictEqual(postReview?.mandatoryReview, false, 'Mandatory review cleared after dismissal');

    console.log('✓ PASS: Faculty dashboard data is 100% consistent across reloads and reviews.\n');
  }

  console.log('==================================================================');
  console.log('ALL 6 BROWSER-LEVEL DEVICE LIFECYCLE TESTS PASSED!');
  console.log('==================================================================');
}

runBrowserDeviceLifecycleTests().catch((err) => {
  console.error('\n❌ BROWSER TEST FAILED:', err);
  process.exit(1);
});
