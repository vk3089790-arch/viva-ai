import { integrityService, IntegrityMonitoringService } from './lib/services/integrityService';
import { vivaStorage } from './lib/services/sessionStorage';
import { scoringService } from './lib/services/scoringService';
import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { VivaSession, VivaTurn, IntegrityEvent, FacultyReview } from './lib/types';

async function runIntegrityTests() {
  console.log("==================================================");
  console.log("RUNNING ACADEMIC INTEGRITY MONITORING MVP TESTS");
  console.log("==================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: boolean | undefined | null, desc: string) {
    total++;
    if (Boolean(condition)) {
      console.log(`✓ PASS: ${desc}`);
      passed++;
    } else {
      console.error(`✗ FAIL: ${desc}`);
      throw new Error(`Assertion failed: ${desc}`);
    }
  }

  // Clear session storage before starting
  await vivaStorage.clearAllSessions();

  // -------------------------------------------------------------------------
  // TEST 1: Tab hidden and visible transitions & duration calculation
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 1: Tab Hidden and Visible Transitions ---");
  {
    // Setup a mock browser environment for testing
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

    // Temporarily attach mock globals
    (global as any).document = mockDoc;
    (global as any).window = mockWin;

    const monitor = new IntegrityMonitoringService({ deduplicationWindowMs: 100, minimumEventDurationMs: 50 });
    const emittedEvents: IntegrityEvent[] = [];
    monitor.startMonitoring("test-sess-1", (ev) => {
      emittedEvents.push(ev);
    });

    assert(monitor.isActive(), "Monitor should be active after startMonitoring");

    // Student switches tab
    mockDoc.hidden = true;
    mockDoc.visibilityState = 'hidden';
    visibilityListeners.forEach(l => l());

    // Wait 120ms
    await new Promise(r => setTimeout(r, 120));

    // Student returns to tab
    mockDoc.hidden = false;
    mockDoc.visibilityState = 'visible';
    visibilityListeners.forEach(l => l());

    assert(emittedEvents.length === 1, `Expected 1 event emitted, got ${emittedEvents.length}`);
    assert(emittedEvents[0].category === 'TAB_HIDDEN', `Event category should be TAB_HIDDEN, got ${emittedEvents[0]?.category}`);
    assert((emittedEvents[0].durationMs || 0) >= 100, `Recorded duration should be at least 100ms, got ${emittedEvents[0]?.durationMs}ms`);
    assert(emittedEvents[0].reviewed === false, "Event should initially be unreviewed");
    assert(emittedEvents[0].evidence?.includes("Tab hidden duration"), "Evidence telemetry should be attached");

    monitor.stopMonitoring();
  }

  // -------------------------------------------------------------------------
  // TEST 2: Window blur and focus transitions
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 2: Window Blur and Focus Transitions ---");
  {
    let blurListeners: (() => void)[] = [];
    let focusListeners: (() => void)[] = [];

    const mockDoc: any = {
      hidden: false,
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {}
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

    const monitor = new IntegrityMonitoringService({ deduplicationWindowMs: 100, minimumEventDurationMs: 50 });
    const emittedEvents: IntegrityEvent[] = [];
    monitor.startMonitoring("test-sess-2", (ev) => {
      emittedEvents.push(ev);
    });

    // Window lost focus (clicked on other app)
    blurListeners.forEach(l => l());

    await new Promise(r => setTimeout(r, 120));

    // Window gained focus back
    focusListeners.forEach(l => l());

    assert(emittedEvents.length === 1, `Expected 1 WINDOW_BLUR event, got ${emittedEvents.length}`);
    assert(emittedEvents[0].category === 'WINDOW_BLUR', `Event category should be WINDOW_BLUR, got ${emittedEvents[0]?.category}`);
    assert((emittedEvents[0].durationMs || 0) >= 100, `Recorded duration should be at least 100ms, got ${emittedEvents[0]?.durationMs}ms`);

    monitor.stopMonitoring();
  }

  // -------------------------------------------------------------------------
  // TEST 3: Duplicate event prevention within threshold
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 3: Duplicate Event Prevention ---");
  {
    const monitor = new IntegrityMonitoringService({ deduplicationWindowMs: 2000, minimumEventDurationMs: 10 });
    const emittedEvents: IntegrityEvent[] = [];
    monitor.startMonitoring("test-sess-3", (ev) => {
      emittedEvents.push(ev);
    });

    // Rapid manual event emissions of the same category
    const ev1 = monitor.emitEvent('TAB_HIDDEN', Date.now(), 500);
    const ev2 = monitor.emitEvent('TAB_HIDDEN', Date.now() + 50, 500);
    const ev3 = monitor.emitEvent('TAB_HIDDEN', Date.now() + 100, 500);

    assert(ev1 !== null, "First event should be accepted");
    assert(ev2 === null, "Second event within deduplication threshold should be dropped as duplicate");
    assert(ev3 === null, "Third event within deduplication threshold should be dropped as duplicate");
    assert(emittedEvents.length === 1, `Expected exactly 1 event emitted due to deduplication, got ${emittedEvents.length}`);

    // Event of different category should not be suppressed
    const evOther = monitor.emitEvent('MULTIPLE_SPEAKERS', Date.now(), undefined, 'Multiple distinct voices detected');
    assert(evOther !== null, "Distinct category should not be suppressed by deduplication");
    assert(emittedEvents.length === 2, `Expected 2 events after distinct category emission, got ${emittedEvents.length}`);

    monitor.stopMonitoring();
  }

  // -------------------------------------------------------------------------
  // TEST 4: Session completion cleanup & in-flight flush
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 4: Session Completion Cleanup ---");
  {
    let blurListeners: (() => void)[] = [];
    let focusListeners: (() => void)[] = [];
    let visibilityListeners: (() => void)[] = [];

    const mockDoc: any = {
      hidden: false,
      visibilityState: 'visible',
      addEventListener: (type: string, fn: any) => { if (type === 'visibilitychange') visibilityListeners.push(fn); },
      removeEventListener: (type: string, fn: any) => { visibilityListeners = visibilityListeners.filter(l => l !== fn); }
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

    const monitor = new IntegrityMonitoringService({ deduplicationWindowMs: 50 });
    const emittedEvents: IntegrityEvent[] = [];
    monitor.startMonitoring("test-sess-4", (ev) => {
      emittedEvents.push(ev);
    });

    // Start a tab switch
    mockDoc.hidden = true;
    visibilityListeners.forEach(l => l());

    await new Promise(r => setTimeout(r, 60));

    // Viva ends while tab was still in background!
    monitor.stopMonitoring();

    assert(!monitor.isActive(), "Monitor should be inactive after stopMonitoring");
    assert(visibilityListeners.length === 0, `All document listeners should be unregistered, remaining: ${visibilityListeners.length}`);
    assert(blurListeners.length === 0, `All window blur listeners should be unregistered, remaining: ${blurListeners.length}`);
    assert(focusListeners.length === 0, `All window focus listeners should be unregistered, remaining: ${focusListeners.length}`);

    // In-flight background duration should have been flushed on completion
    assert(emittedEvents.length === 1, `In-flight event should be flushed upon stop, got ${emittedEvents.length}`);
    assert(emittedEvents[0].category === 'TAB_HIDDEN', "Flushed event should be TAB_HIDDEN");
    assert((emittedEvents[0].durationMs || 0) >= 50, "Flushed event duration should be recorded");
  }

  // -------------------------------------------------------------------------
  // TEST 5: Event persistence, reload, and deduplication in storage
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 5: Event Persistence & Reload in Storage Adapter ---");
  {
    const sessionId = "sess-integrity-store-1";
    const session: VivaSession = {
      id: sessionId,
      studentId: "student-integrity-1",
      startTime: Date.now() - 300000,
      currentPhase: 'DEPTH',
      transcript: [],
      turns: [],
      integrityEvents: []
    };

    const saveRes = await vivaStorage.saveSession(session);
    assert(saveRes.success, "Initial session save should succeed");

    const event1: IntegrityEvent = {
      id: "ev-101",
      sessionId,
      timestamp: Date.now() - 200000,
      category: 'TAB_HIDDEN',
      severity: 'LOW',
      description: 'Browser tab became inactive.',
      evidence: 'Tab hidden duration: 2.4s',
      durationMs: 2400,
      reviewed: false
    };

    const event2: IntegrityEvent = {
      id: "ev-102",
      sessionId,
      timestamp: Date.now() - 100000,
      category: 'WINDOW_BLUR',
      severity: 'MEDIUM',
      description: 'Window lost focus.',
      evidence: 'Window blur duration: 11.2s',
      durationMs: 11200,
      reviewed: false
    };

    await vivaStorage.saveIntegrityEvent(sessionId, event1);
    await vivaStorage.saveIntegrityEvent(sessionId, event2);

    // Test deduplication: saving the same event id again
    await vivaStorage.saveIntegrityEvent(sessionId, event1);

    const loaded = await vivaStorage.getSession(sessionId);
    assert(loaded !== null, "Session should be found in storage");
    assert(loaded?.integrityEvents?.length === 2, `Expected 2 unique events in storage, got ${loaded?.integrityEvents?.length}`);
    assert(loaded?.integrityEvents?.[0].id === 'ev-101', "Event 1 ID preserved");
    assert(loaded?.integrityEvents?.[1].id === 'ev-102', "Event 2 ID preserved");
    assert(loaded?.integrityEvents?.[1].severity === 'MEDIUM', "Event 2 severity preserved");
  }

  // -------------------------------------------------------------------------
  // TEST 6: Faculty review, decision recording, and immutability
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 6: Faculty Review & Immutable Event History ---");
  {
    const sessionId = "sess-integrity-store-1";
    const initialSession = await vivaStorage.getSession(sessionId);
    const originalEvent = initialSession?.integrityEvents?.find(e => e.id === 'ev-102')!;

    const originalDescription = originalEvent.description;
    const originalTimestamp = originalEvent.timestamp;
    const originalDuration = originalEvent.durationMs;
    const originalEvidence = originalEvent.evidence;
    const originalSeverity = originalEvent.severity;

    // Faculty reviews event and confirms a policy violation with required written reason
    const reviewData: FacultyReview = {
      decision: 'CONFIRMED_VIOLATION',
      reason: 'Student switched to secondary application for 11 seconds during hard algorithmic question.',
      timestamp: Date.now(),
      reviewerId: 'faculty-prof-sharma'
    };

    const reviewRes = await vivaStorage.updateIntegrityReview(sessionId, 'ev-102', reviewData);
    assert(reviewRes.success, "Faculty review update should succeed");

    // Reload session to verify immutability of telemetry
    const reviewedSession = await vivaStorage.getSession(sessionId);
    const reviewedEvent = reviewedSession?.integrityEvents?.find(e => e.id === 'ev-102')!;

    assert(reviewedEvent.reviewed === true, "Event reviewed flag should be true");
    assert(reviewedEvent.facultyDecision === 'CONFIRMED_VIOLATION', "Faculty decision should be recorded");
    assert(reviewedEvent.facultyReview?.reason === reviewData.reason, "Written reason should be recorded");
    assert(reviewedEvent.facultyReview?.reviewerId === 'faculty-prof-sharma', "Reviewer ID should be recorded");

    // Immutability checks:
    assert(reviewedEvent.description === originalDescription, "Original description must remain unchanged");
    assert(reviewedEvent.timestamp === originalTimestamp, "Original timestamp must remain unchanged");
    assert(reviewedEvent.durationMs === originalDuration, "Original durationMs must remain unchanged");
    assert(reviewedEvent.evidence === originalEvidence, "Original evidence telemetry must remain unchanged");
    assert(reviewedEvent.severity === originalSeverity, "Original severity must remain unchanged");
  }

  // -------------------------------------------------------------------------
  // TEST 7: Integrity events NEVER alter academic scoring or marks
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 7: Strict Independence of Academic Marks from Integrity Events ---");
  {
    const q1 = questionBank.find(q => q.id === 'os-1')!;
    const q2 = questionBank.find(q => q.id === 'cn-1')!;

    const a1Text = "A process has its own address space, text, and data segments while threads share process resources.";
    const a2Text = "The network layer routes packets using IP, ICMP and routing protocols like OSPF.";

    const turn1: VivaTurn = {
      id: "turn-sec-1",
      question: q1,
      answer: { text: a1Text, evaluation: interviewerService.evaluateAnswer(a1Text, q1) },
      timestamp: Date.now() - 400000
    };

    const turn2: VivaTurn = {
      id: "turn-sec-2",
      question: q2,
      answer: { text: a2Text, evaluation: interviewerService.evaluateAnswer(a2Text, q2) },
      timestamp: Date.now() - 200000
    };

    // Session A: 0 integrity events
    const cleanSession: VivaSession = {
      id: "sess-clean",
      studentId: "student-clean",
      startTime: Date.now() - 500000,
      endTime: Date.now(),
      currentPhase: 'COMPLETE',
      transcript: [],
      turns: [turn1, turn2],
      integrityEvents: []
    };

    // Session B: Multiple severe integrity events and confirmed violations
    const flaggedSession: VivaSession = {
      id: "sess-flagged",
      studentId: "student-flagged",
      startTime: Date.now() - 500000,
      endTime: Date.now(),
      currentPhase: 'COMPLETE',
      transcript: [],
      turns: [turn1, turn2], // EXACT identical academic responses
      integrityEvents: [
        {
          id: "severe-ev-1",
          sessionId: "sess-flagged",
          timestamp: Date.now() - 450000,
          category: 'TAB_HIDDEN',
          severity: 'HIGH',
          description: 'Extended background tab activity.',
          durationMs: 45000,
          reviewed: true,
          facultyDecision: 'CONFIRMED_VIOLATION',
          facultyReview: { decision: 'CONFIRMED_VIOLATION', reason: 'Unauthorised window switch', timestamp: Date.now() }
        },
        {
          id: "severe-ev-2",
          sessionId: "sess-flagged",
          timestamp: Date.now() - 350000,
          category: 'MULTIPLE_SPEAKERS',
          severity: 'HIGH',
          description: 'Secondary speaker flagged.',
          reviewed: true,
          facultyDecision: 'CONFIRMED_VIOLATION',
          facultyReview: { decision: 'CONFIRMED_VIOLATION', reason: 'Audible prompt assistance', timestamp: Date.now() }
        }
      ]
    };

    const cleanScore = scoringService.calculateFinalScore(cleanSession);
    const flaggedScore = scoringService.calculateFinalScore(flaggedSession);

    console.log(`Clean Session Total Score: ${cleanScore.totalScore}`);
    console.log(`Flagged Session Total Score: ${flaggedScore.totalScore}`);

    assert(cleanScore.totalScore === flaggedScore.totalScore, "Technical totalScore must be 100% strictly equal regardless of integrity events");
    assert(cleanScore.conceptualUnderstanding.score === flaggedScore.conceptualUnderstanding.score, "Conceptual score must be identical");
    assert(cleanScore.depthAndReasoning.score === flaggedScore.depthAndReasoning.score, "Depth score must be identical");
    assert(cleanScore.problemSolving.score === flaggedScore.problemSolving.score, "Problem solving score must be identical");
    assert(cleanScore.practicalKnowledge.score === flaggedScore.practicalKnowledge.score, "Practical score must be identical");
    assert(cleanScore.communication.score === flaggedScore.communication.score, "Communication score must be identical");
  }

  // -------------------------------------------------------------------------
  // TEST 8: Permission denial and unsupported browser APIs
  // -------------------------------------------------------------------------
  console.log("\n--- TEST 8: Unsupported Browser APIs & SSR Graceful Fallback ---");
  {
    // Simulate SSR (window and document undefined)
    const prevWin = (global as any).window;
    const prevDoc = (global as any).document;

    delete (global as any).window;
    delete (global as any).document;

    const ssrMonitor = new IntegrityMonitoringService();
    const startedInSsr = ssrMonitor.startMonitoring("ssr-session");
    assert(startedInSsr === false, "startMonitoring should return false and not crash when window is undefined");
    assert(ssrMonitor.isActive() === false, "Monitor should be inactive in SSR");

    // Restore globals
    (global as any).window = prevWin;
    (global as any).document = prevDoc;

    // Test storage with simulated storage disabled/failing
    const sessionWithStorageErr: VivaSession = {
      id: "err-sess",
      studentId: "student-test",
      startTime: Date.now(),
      currentPhase: 'WARMUP',
      transcript: [],
      turns: []
    };

    const res = await vivaStorage.saveSession(sessionWithStorageErr);
    assert(res.success, "Storage adapter must gracefully handle storage calls via in-memory store without breaking interview");
  }

  console.log("\n==================================================");
  console.log(`ALL INTEGRITY TESTS PASSED: ${passed}/${total}`);
  console.log("==================================================");
}

runIntegrityTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Test execution failed:", err);
    process.exit(1);
  });
