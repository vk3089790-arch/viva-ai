import assert from 'assert';
import { ServerDatabase } from './lib/server/db';
import { interviewerService } from './lib/services/interviewerService';
import { questionBank } from './lib/data/questionBank';
import { scoringService } from './lib/services/scoringService';
import { DeviceAvailabilityEvent, VivaSession } from './lib/types';

async function runTests() {
  console.log("==================================================================");
  console.log("RUNNING OCTOBER 16 VIRTUAL MEMORY & DEVICE LIFECYCLE AUDIT TESTS");
  console.log("==================================================================\n");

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

  // =========================================================================
  // ISSUE A: CAMERA RECOVERY WINDOW & LIFECYCLE TRACE
  // =========================================================================
  console.log("--- PART 1: Camera Device Event Lifecycle & Institutional Policy ---");

  const db = new ServerDatabase(':memory:');
  const sessId = 'test-session-camera-audit';
  const startTime = Date.now();

  const initialSession: VivaSession = {
    id: sessId,
    studentId: 'student-oct16',
    startTime,
    currentPhase: 'DEPTH',
    status: 'IN_PROGRESS',
    transcript: [],
    turns: [],
    integrityEvents: [],
    deviceHistory: [],
    incidentCount: 0,
    enforcementStage: 'NORMAL',
  };
  db.saveSession(initialSession);

  // 1. Initial camera loss triggers 20-second recovery deadline
  const camLoss1: DeviceAvailabilityEvent = {
    id: 'dev-1',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: startTime,
    details: 'Camera disabled by student',
  };
  const lossRes1 = db.saveDeviceEvent(sessId, camLoss1);
  check(lossRes1.success, "First camera unavailable event recorded successfully");
  const actualDeadline = lossRes1.data?.recoveryDeadline!;
  check(actualDeadline > startTime && Math.abs(actualDeadline - (startTime + 20000)) < 2000, "Recovery deadline pinned to initial interruption + 20 seconds");
  check(lossRes1.data?.session?.terminatedDevice === 'camera', "Terminated device set to camera");

  // 2. Strict policy enforcement: repeated events do NOT extend the deadline
  const camLoss2: DeviceAvailabilityEvent = {
    id: 'dev-2',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: startTime + 5000,
    details: 'Camera disabled by student',
  };
  const lossRes2 = db.saveDeviceEvent(sessId, camLoss2);
  check(lossRes2.data?.recoveryDeadline === actualDeadline, "Subsequent unavailable events do not push back or extend 20s recovery deadline");

  // 3. Camera restoration clears recovery deadline
  const camRestore: DeviceAvailabilityEvent = {
    id: 'dev-3',
    device: 'camera',
    status: 'RESTORED',
    reason: 'RECOVERED',
    timestamp: startTime + 10000,
  };
  const restoreRes = db.saveDeviceEvent(sessId, camRestore);
  check(restoreRes.data?.recoveryDeadline === null, "Recovery deadline legitimately cleared upon camera restoration");
  check(restoreRes.data?.session?.terminatedDevice === undefined, "terminatedDevice cleared upon camera restoration");

  // 4. True expiration terminates session without policy dilution
  const sessExpiredId = 'test-session-expired';
  db.saveSession({
    ...initialSession,
    id: sessExpiredId,
    startTime: startTime - 30000,
    recoveryDeadline: startTime - 1000, // already elapsed
  });
  const lateEvent: DeviceAvailabilityEvent = {
    id: 'dev-late',
    device: 'camera',
    status: 'UNAVAILABLE',
    reason: 'TRACK_DISABLED',
    timestamp: startTime,
  };
  const termRes = db.saveDeviceEvent(sessExpiredId, lateEvent);
  check(termRes.data?.session?.status === 'TERMINATED', "Elapsed 20-second window correctly terminates session");
  check(termRes.data?.session?.terminationReason?.includes('Continuous 20-second recovery window elapsed'), "Reason cites 20-second continuous recovery window");

  // =========================================================================
  // ISSUE B: VIRTUAL MEMORY EVALUATOR REGRESSION TESTS
  // =========================================================================
  console.log("\n--- PART 2: Virtual Memory Evaluator & Concept Differentiation ---");

  const qVM = questionBank.find(q => q.id === 'os-3')!;
  check(qVM !== undefined, "Question os-3 found in questionBank");

  // TEST 1: Exact Saved Transcript from Session f957fd52-5834-4fed-bf71-3ec173830afd
  const exactSavedTranscript = "virtual memory is like a virtual environment which does not have physical memory instead it has memory which is  does not exist but still perfornm the task it is like a sandbox";
  const evalExact = interviewerService.evaluateAnswer(exactSavedTranscript, qVM);
  console.log("Exact Saved Answer Eval:", evalExact);

  check(evalExact.level === 'PARTIAL', "Saved answer receives PARTIAL (not 1/5 WEAK)");
  check(evalExact.score === 2, "Saved answer receives 2/5 recognizing conceptual understanding");
  check(evalExact.relevance === 'RELEVANT', "Saved answer is RELEVANT");
  check(evalExact.disposition === 'ANSWERED', "Saved answer disposition is ANSWERED");
  check(!evalExact.matchedConcepts.includes('uses disk as extension of ram'), "Does NOT falsely award credit for disk-backed paging");
  check(!evalExact.matchedConcepts.includes('page faults'), "Does NOT falsely award credit for page faults");
  check(evalExact.missingConcepts.includes('uses disk as extension of ram'), "Correctly identifies disk-backed paging as missing");
  check(evalExact.missingConcepts.includes('page faults'), "Correctly identifies page faults as missing");
  check(evalExact.missingConcepts.includes('solves physical memory limits'), "Correctly identifies physical memory limits as missing");
  check(evalExact.reason.includes('sandbox') || evalExact.reason.includes('virtual environment') || evalExact.reason.includes('abstract environment'), "Reason identifies partial conceptual understanding of sandbox/environment");
  check(evalExact.reason.includes('disk-backed paging') || evalExact.reason.includes('secondary storage'), "Reason clearly states disk-backed paging is missing");
  check(evalExact.reason.includes('page faults'), "Reason clearly states page faults are missing");

  // TEST 2: Vague Answer
  const vagueAns = "virtual memory is memory in computers that helps memory work";
  const evalVague = interviewerService.evaluateAnswer(vagueAns, qVM);
  console.log("\nVague Answer Eval:", evalVague);

  check(evalVague.level === 'WEAK', "Vague answer receives WEAK");
  check(evalVague.score === 1, "Vague answer scores 1/5");
  check(evalVague.matchedConcepts.length === 0, "Vague answer matches 0 concepts");
  check(evalVague.reason.includes('vague'), "Reason explicitly notes that answer is vague");
  check(evalVague.missingConcepts.length === 3, "All 3 core concepts marked missing");

  // TEST 3: Virtual Addressing Only (No Disk Usage / Page Faults)
  const addressingOnlyAns = "Virtual memory provides an abstract virtual address space for each process with logical address translation.";
  const evalAddressing = interviewerService.evaluateAnswer(addressingOnlyAns, qVM);
  console.log("\nAddressing Only Eval:", evalAddressing);

  check(evalAddressing.level === 'PARTIAL', "Addressing-only answer receives PARTIAL");
  check(evalAddressing.score === 2, "Addressing-only answer scores 2/5");
  check(!evalAddressing.matchedConcepts.includes('uses disk as extension of ram'), "Addressing only does NOT match disk-backed paging");
  check(!evalAddressing.matchedConcepts.includes('page faults'), "Addressing only does NOT match page faults");
  check(evalAddressing.reason.includes('virtual addressing') || evalAddressing.reason.includes('abstract environment'), "Reason identifies virtual addressing understanding");
  check(evalAddressing.reason.includes('disk-backed paging'), "Reason clearly notes disk-backed paging is missing");

  // TEST 4: Page Faults Only
  const pageFaultsOnlyAns = "In virtual memory when a requested memory address is not currently in physical RAM, a page fault occurs which triggers demand paging.";
  const evalFaults = interviewerService.evaluateAnswer(pageFaultsOnlyAns, qVM);
  console.log("\nPage Faults Only Eval:", evalFaults);

  check(evalFaults.matchedConcepts.includes('page faults'), "Page faults only matches 'page faults'");
  check(!evalFaults.matchedConcepts.includes('uses disk as extension of ram'), "Page faults only does NOT match disk usage without disk mention");
  check(!evalFaults.matchedConcepts.includes('solves physical memory limits'), "Page faults only does NOT match physical memory limits");
  check(evalFaults.score === 2, "Page faults only receives 2/5");
  check(evalFaults.level === 'PARTIAL', "Page faults only receives PARTIAL");

  // TEST 5: Disk-Backed Paging Only
  const diskOnlyAns = "Virtual memory uses secondary storage disk as an extension of RAM through swapping to disk.";
  const evalDisk = interviewerService.evaluateAnswer(diskOnlyAns, qVM);
  console.log("\nDisk Only Eval:", evalDisk);

  check(evalDisk.matchedConcepts.includes('uses disk as extension of ram'), "Disk-backed paging matches 'uses disk as extension of ram'");
  check(!evalDisk.matchedConcepts.includes('page faults'), "Disk only does NOT match page faults");
  check(evalDisk.score === 2, "Disk only receives 2/5");
  check(evalDisk.level === 'PARTIAL', "Disk only receives PARTIAL");

  // TEST 6: Technically Correct and Comprehensive Answer
  const techCorrectAns = "Virtual memory provides a virtual address space using paging and frames, utilizing secondary storage disk-backed memory as an extension of RAM. When a page is missing from physical memory, page faults trigger demand paging to solve physical memory limitations.";
  const evalTech = interviewerService.evaluateAnswer(techCorrectAns, qVM);
  console.log("\nTechnically Correct Eval:", evalTech);

  check(evalTech.level === 'STRONG', "Comprehensive answer receives STRONG");
  check(evalTech.score === 5, "Comprehensive answer receives 5/5");
  check(evalTech.matchedConcepts.includes('uses disk as extension of ram'), "Matches disk-backed paging");
  check(evalTech.matchedConcepts.includes('page faults'), "Matches page faults");
  check(evalTech.matchedConcepts.includes('solves physical memory limits'), "Matches physical memory limits");
  check(evalTech.missingConcepts.length === 0, "No missing concepts");

  // TEST 7: Rubric and Score Preservation Verification
  console.log("\n--- PART 3: Rubric & Score Calculation Verification ---");
  const testSessionWithTurns: VivaSession = {
    ...initialSession,
    turns: [
      {
        id: 'turn-1',
        question: questionBank.find(q => q.id === 'os-1')!,
        answer: {
          text: 'a process is program in execution and thread is smallest unit of program a process has its own memory space while thread share the memory space',
          evaluation: interviewerService.evaluateAnswer('a process is program in execution and thread is smallest unit of program a process has its own memory space while thread share the memory space', questionBank.find(q => q.id === 'os-1')!)
        }
      },
      {
        id: 'turn-2',
        question: questionBank.find(q => q.id === 'os-2')!,
        answer: {
          text: 'there are 4 condition for deadlock to occur -   1 hold and wait 2 no preemption 3 circular wait 4 mutual exclusion',
          evaluation: interviewerService.evaluateAnswer('there are 4 condition for deadlock to occur -   1 hold and wait 2 no preemption 3 circular wait 4 mutual exclusion', questionBank.find(q => q.id === 'os-2')!)
        }
      },
      {
        id: 'turn-3',
        question: qVM,
        answer: {
          text: exactSavedTranscript,
          evaluation: evalExact
        }
      }
    ]
  };

  const calculatedScore = scoringService.calculateFinalScore(testSessionWithTurns);
  check(calculatedScore !== null, "Final score calculated from preserved completed turns");
  check(calculatedScore!.conceptualUnderstanding.score > 0, "Conceptual understanding scored");
  check(calculatedScore!.depthAndReasoning.score > 0, "Depth & reasoning scored");
  check(calculatedScore!.totalScore > 0, "Total score preserved without deduction from interruption");

  console.log("\n==================================================================");
  console.log(`ALL OCTOBER 16 AUDIT TESTS PASSED: ${testsPassed} / ${testsTotal} (100% SUCCESS)`);
  console.log("==================================================================");
}

runTests().catch(err => {
  console.error("Test failed with error:", err);
  process.exit(1);
});
