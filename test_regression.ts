import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { vivaStorage } from './lib/services/sessionStorage';
import { VivaTurn, VivaSession, Question } from './lib/types';

async function runRegressionTests() {
  console.log("==================================================");
  console.log("RUNNING VIVAAI REGRESSION TEST SUITE (A - J)");
  console.log("==================================================");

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
  // TEST A: Virtual-memory answer recognizes physical-memory limitations
  // =========================================================================
  console.log("\n--- TEST A: Virtual-memory answer recognizes physical-memory limitations ---");
  const qVM = questionBank.find(q => q.id === 'os-3')!;
  
  // Test variations of expressing physical memory limitations
  const vmAns1 = "Virtual memory allows a process to use an address space larger than available physical RAM by using secondary storage when RAM is insufficient.";
  const evalVM1 = interviewerService.evaluateAnswer(vmAns1, qVM);
  console.log("VM Eval 1:", evalVM1);
  assert(evalVM1.matchedConcepts.includes('solves physical memory limits'), "VM Ans 1 matches 'solves physical memory limits'");
  assert(evalVM1.matchedConcepts.includes('uses disk as extension of ram'), "VM Ans 1 matches 'uses disk as extension of ram'");
  assert(evalVM1.level === 'STRONG' || evalVM1.level === 'PARTIAL', "VM Ans 1 is STRONG or PARTIAL");
  assert(evalVM1.relevance === 'RELEVANT', "VM Ans 1 is RELEVANT");

  const vmAns2 = "Virtual memory helps overcome physical RAM limitations without requiring all pages to remain in RAM. When pages are missing, page faults occur and secondary storage is used.";
  const evalVM2 = interviewerService.evaluateAnswer(vmAns2, qVM);
  console.log("VM Eval 2:", evalVM2);
  assert(evalVM2.matchedConcepts.includes('solves physical memory limits'), "VM Ans 2 matches 'solves physical memory limits'");
  assert(evalVM2.matchedConcepts.includes('page faults'), "VM Ans 2 matches 'page faults'");
  assert(evalVM2.level === 'STRONG', "VM Ans 2 covers all 3 concepts and is STRONG");

  // =========================================================================
  // TEST B: A virtual-memory answer is evaluated against the virtual-memory question
  // =========================================================================
  console.log("\n--- TEST B: Virtual-memory answer evaluated against virtual-memory question ---");
  const vmDetailedAns = "Virtual memory provides a virtual address space using paging and frames with address translation. When pages are not in memory, page faults occur and the OS retrieves them, using secondary storage when RAM is insufficient to overcome physical RAM limitations.";
  const evalB = interviewerService.evaluateAnswer(vmDetailedAns, qVM);
  console.log("Eval B:", evalB);
  assert(evalB.level === 'STRONG', "Detailed VM answer is STRONG");
  assert(evalB.score === 5, "Detailed VM answer scores 5/5");
  assert(evalB.matchedConcepts.length === 3, "All 3 VM expected concepts matched");
  assert(evalB.missingConcepts.length === 0, "No missing concepts for detailed VM answer");

  // =========================================================================
  // TEST C: An OS overview follow-up is evaluated against its own expected concepts
  // =========================================================================
  console.log("\n--- TEST C: OS overview follow-up evaluated against its own expected concepts ---");
  const turn1: VivaTurn = {
    id: "turn-vm",
    question: qVM,
    answer: {
      text: "Virtual memory uses secondary storage for paging and handling page faults.",
      evaluation: {
        level: 'PARTIAL',
        score: 3,
        matchedConcepts: ['uses disk as extension of ram', 'page faults'],
        missingConcepts: ['solves physical memory limits'],
        reason: 'Good start, but missing some depth.',
        relevance: 'RELEVANT',
        disposition: 'ANSWERED'
      }
    },
    timestamp: Date.now()
  };

  const followUpQ = await interviewerService.generateNextQuestion('DEPTH', [turn1], questionBank, turn1);
  assert(followUpQ !== null, "Follow-up question generated");
  assert(followUpQ!.isFollowUp === true, "isFollowUp is true");
  assert(followUpQ!.id !== qVM.id, "Follow-up question has its OWN unique ID");
  assert(followUpQ!.text.includes("Operating Systems"), "Follow-up question asks about Operating Systems");
  console.log("Follow-up Q Expected Concepts:", followUpQ!.expectedConcepts);
  
  // Verify expected concepts belong to OS, NOT Virtual Memory!
  const hasVMSpecificConcept = followUpQ!.expectedConcepts.some(c => c.concept.includes('page faults'));
  assert(!hasVMSpecificConcept, "Follow-up question DOES NOT have virtual memory page-fault concept");

  // Now evaluate student OS overview answer against the followUpQ
  const osOverviewAns = "An operating system handles process management and CPU scheduling, memory management for allocating RAM, and resource allocation with hardware abstraction for devices and files.";
  const evalC = interviewerService.evaluateAnswer(osOverviewAns, followUpQ!);
  console.log("Eval C (OS Overview):", evalC);
  assert(evalC.level === 'STRONG', "OS overview answer is evaluated as STRONG against OS follow-up");
  assert(evalC.score >= 4, "OS overview answer scores 4 or 5");
  assert(evalC.relevance === 'RELEVANT', "OS overview answer is RELEVANT");

  // =========================================================================
  // TEST D: Incomplete but relevant process/thread answer gets partial credit
  // =========================================================================
  console.log("\n--- TEST D: Incomplete but relevant process/thread answer ---");
  const qOS1 = questionBank.find(q => q.id === 'os-1')!;
  const incompleteAns = "A process is a program and thread is the small unit which together makes execution possible.";
  const evalD = interviewerService.evaluateAnswer(incompleteAns, qOS1);
  console.log("Eval D:", evalD);
  assert(evalD.level === 'PARTIAL', "Incomplete process/thread answer is PARTIAL");
  assert(evalD.score >= 2 && evalD.score <= 3, "Score is partial (2 or 3 / 5)");
  assert(evalD.relevance === 'RELEVANT', "Relevance is RELEVANT (NOT OFF_TOPIC)");
  assert(evalD.disposition === 'ANSWERED', "Disposition is ANSWERED");
  assert(evalD.level !== 'STRONG', "Not marked STRONG because memory isolation & resource sharing are missing");

  // =========================================================================
  // TEST E: "I don't know, can we move to the next one?" is SKIPPED, not OFF_TOPIC
  // =========================================================================
  console.log("\n--- TEST E: Student Skip Request ---");
  const skipPhrases = [
    "I don't know, can we move to the next one?",
    "I don't know",
    "I don't know the answer",
    "Can we move to the next question?",
    "Skip this question",
    "I am unable to answer"
  ];

  for (const phrase of skipPhrases) {
    const evalSkip = interviewerService.evaluateAnswer(phrase, qOS1);
    assert(evalSkip.disposition === 'SKIPPED', `'${phrase}' has disposition SKIPPED`);
    assert(evalSkip.level === 'WEAK', `'${phrase}' level is WEAK`);
    assert(evalSkip.score === 0, `'${phrase}' score is 0/5`);
    assert(evalSkip.missingConcepts.length === 0, `'${phrase}' does not spam missing concepts`);
  }

  // Also verify generateNextQuestion on SKIPPED moves to next question without follow-up
  const turnSkip: VivaTurn = {
    id: "turn-skip-1",
    question: qOS1,
    answer: {
      text: "I don't know, can we move to the next one?",
      evaluation: interviewerService.evaluateAnswer("I don't know, can we move to the next one?", qOS1)
    },
    timestamp: Date.now()
  };
  const nextAfterSkip = await interviewerService.generateNextQuestion('FUNDAMENTALS', [turnSkip], questionBank, turnSkip);
  assert(nextAfterSkip !== null, "Next question generated after skip");
  assert(nextAfterSkip!.isFollowUp === false, "After skip, question is NOT a follow-up");
  assert(nextAfterSkip!.id !== qOS1.id, "After skip, new approved question is selected");

  // =========================================================================
  // TEST F: Song lyrics remain OFF_TOPIC
  // =========================================================================
  console.log("\n--- TEST F: Song lyrics remain OFF_TOPIC ---");
  const lyricsAns = "Khoya Khoya Khoya Dil Se Taron Mein Chamke Jiski Do Aankhen...";
  const evalF = interviewerService.evaluateAnswer(lyricsAns, qOS1);
  console.log("Eval F:", evalF);
  assert(evalF.disposition === 'OFF_TOPIC', "Song lyrics disposition is OFF_TOPIC");
  assert(evalF.relevance === 'OFF_TOPIC', "Song lyrics relevance is OFF_TOPIC");
  assert(evalF.score === 0, "Song lyrics score is 0/5");

  // =========================================================================
  // TEST G: Existing 2NF/3NF and BST tests still pass
  // =========================================================================
  console.log("\n--- TEST G: Existing 2NF/3NF and BST tests ---");
  const q2NF = questionBank.find(q => q.id === 'dbms-1')!;
  const a2NF = "2nf second normal form means there is no partial dependency and every non key attribute depends on the whole primary key. 3nf third normal form means there is no transitive depend and non key attributes should not depend on another non key attribute.";
  const eval2NF = interviewerService.evaluateAnswer(a2NF, q2NF);
  assert(eval2NF.level === 'STRONG', "2NF/3NF answer is STRONG");
  assert(eval2NF.score === 5, "2NF/3NF score is 5/5");

  const qBST = questionBank.find(q => q.id === 'ds-1')!;
  const aBST = "A binary search tree has smaller values on the left and greater values on the right. The average search complexity is O of log n.";
  const evalBST = interviewerService.evaluateAnswer(aBST, qBST);
  assert(evalBST.level === 'STRONG', "BST answer is STRONG");
  assert(evalBST.score === 5, "BST score is 5/5");

  // =========================================================================
  // TEST H: Question IDs and transcript/evaluation associations remain correct after multiple turns
  // =========================================================================
  console.log("\n--- TEST H: Multiple turns association & audit history ---");
  await vivaStorage.clearAllSessions();

  const multiTurnSession: VivaSession = {
    id: "sess-multi-turn-001",
    studentId: "student-regression-test",
    startTime: Date.now() - 100000,
    currentPhase: 'DEPTH',
    transcript: [],
    turns: []
  };

  // Turn 1: Process vs thread
  const turnH1: VivaTurn = {
    id: "turn-h-1",
    question: { ...qOS1 },
    answer: {
      text: incompleteAns,
      evaluation: evalD
    },
    timestamp: Date.now() - 80000
  };
  multiTurnSession.turns.push(turnH1);
  multiTurnSession.transcript.push(
    { id: "tr-1", speaker: 'AI', text: qOS1.text, timestamp: Date.now() - 85000 },
    { id: "tr-2", speaker: 'STUDENT', text: incompleteAns, timestamp: Date.now() - 80000, turnId: turnH1.id }
  );

  // Turn 2: Virtual Memory
  const turnH2: VivaTurn = {
    id: "turn-h-2",
    question: { ...qVM },
    answer: {
      text: vmDetailedAns,
      evaluation: evalB
    },
    timestamp: Date.now() - 50000
  };
  multiTurnSession.turns.push(turnH2);
  multiTurnSession.transcript.push(
    { id: "tr-3", speaker: 'AI', text: qVM.text, timestamp: Date.now() - 55000 },
    { id: "tr-4", speaker: 'STUDENT', text: vmDetailedAns, timestamp: Date.now() - 50000, turnId: turnH2.id }
  );

  // Turn 3: Skip
  const turnH3: VivaTurn = {
    id: "turn-h-3",
    question: { ...q2NF },
    answer: {
      text: "I don't know, can we move to the next one?",
      evaluation: interviewerService.evaluateAnswer("I don't know, can we move to the next one?", q2NF)
    },
    timestamp: Date.now() - 20000
  };
  multiTurnSession.turns.push(turnH3);
  multiTurnSession.transcript.push(
    { id: "tr-5", speaker: 'AI', text: q2NF.text, timestamp: Date.now() - 25000 },
    { id: "tr-6", speaker: 'STUDENT', text: "I don't know, can we move to the next one?", timestamp: Date.now() - 20000, turnId: turnH3.id }
  );

  // Save session
  await vivaStorage.saveSession(multiTurnSession);

  // Reload session and verify associations
  const reloadedMulti = await vivaStorage.getSession("sess-multi-turn-001");
  assert(reloadedMulti !== null, "Multi-turn session reloaded");
  assert(reloadedMulti!.turns.length === 3, "Contains 3 turns");
  
  // Verify Turn 1
  assert(reloadedMulti!.turns[0].id === "turn-h-1", "Turn 1 ID matches");
  assert(reloadedMulti!.turns[0].question.id === "os-1", "Turn 1 question is os-1");
  assert(reloadedMulti!.turns[0].answer?.text === incompleteAns, "Turn 1 answer preserved");
  assert(reloadedMulti!.turns[0].answer?.evaluation?.level === 'PARTIAL', "Turn 1 eval is PARTIAL");

  // Verify Turn 2
  assert(reloadedMulti!.turns[1].id === "turn-h-2", "Turn 2 ID matches");
  assert(reloadedMulti!.turns[1].question.id === "os-3", "Turn 2 question is os-3");
  assert(reloadedMulti!.turns[1].answer?.text === vmDetailedAns, "Turn 2 answer preserved");
  assert(reloadedMulti!.turns[1].answer?.evaluation?.level === 'STRONG', "Turn 2 eval is STRONG");

  // Verify Turn 3
  assert(reloadedMulti!.turns[2].id === "turn-h-3", "Turn 3 ID matches");
  assert(reloadedMulti!.turns[2].question.id === "dbms-1", "Turn 3 question is dbms-1");
  assert(reloadedMulti!.turns[2].answer?.evaluation?.disposition === 'SKIPPED', "Turn 3 disposition is SKIPPED");

  // Verify transcript associations
  const studentSegments = reloadedMulti!.transcript.filter(t => t.speaker === 'STUDENT');
  assert(studentSegments[0].turnId === "turn-h-1", "Transcript 1 linked to Turn 1");
  assert(studentSegments[1].turnId === "turn-h-2", "Transcript 2 linked to Turn 2");
  assert(studentSegments[2].turnId === "turn-h-3", "Transcript 3 linked to Turn 3");

  // =========================================================================
  // TEST I: Multi-concept questions with single matched concept do NOT produce 5/5
  // =========================================================================
  console.log("\n--- TEST I: Multi-concept questions with single matched concept do NOT produce 5/5 ---");
  const qTCP = questionBank.find(q => q.id === 'cn-2')!;
  const tcpSingleMatchAns = "TCP handles flow control using the sliding window protocol where the receiver advertises window size.";
  const evalTCPSingle = interviewerService.evaluateAnswer(tcpSingleMatchAns, qTCP);
  console.log("Eval I (TCP Single Concept):", evalTCPSingle);
  assert(evalTCPSingle.matchedConcepts.length === 1, "Only 1 concept matched for TCP");
  assert(evalTCPSingle.missingConcepts.includes('acknowledgment'), "Acknowledgment is missing");
  assert(evalTCPSingle.level === 'PARTIAL', "Evaluation level is PARTIAL");
  assert(evalTCPSingle.score === 3, "Score is 3/5 for TCP single match");
  assert(evalTCPSingle.score < 5, "Single matched concept does NOT produce 5/5 on multi-concept question");

  // Hypothetical 90%-weighted single concept
  const qMulti90: Question = {
    id: 'test-q-multi-90',
    subject: 'Computer Science',
    topic: 'Computer Networks',
    text: 'Explain flow control.',
    difficulty: 'medium',
    expectedConcepts: [
      { concept: 'sliding window', weight: 90, aliases: ['sliding window'] },
      { concept: 'buffer capacity', weight: 10, aliases: ['buffer capacity'] }
    ]
  };
  const evalMulti90 = interviewerService.evaluateAnswer("sliding window", qMulti90);
  assert(evalMulti90.matchedConcepts.length === 1, "1 concept matched");
  assert(evalMulti90.score === 4, "Score is capped at 4/5 (NOT 5/5) for multi-concept question with 1 match");
  assert(evalMulti90.score < 5, "Multi-concept question with 1 match never produces 5/5");

  // =========================================================================
  // TEST J: Question where one concept is sufficient for full credit receives 5/5
  // =========================================================================
  console.log("\n--- TEST J: Question where one concept is sufficient for full credit receives 5/5 ---");
  const qOSI = questionBank.find(q => q.id === 'cn-1')!;
  assert(qOSI.expectedConcepts.length === 1, "OSI routing has 1 expected concept");
  assert(qOSI.expectedConcepts[0].weight === 100, "OSI routing concept weight is 100");

  const osiStudentAns = "The network layer of OSI model is responsible for routing packets from the source network to the destination network ... IP ... ICMP, OSPF and RIP.";
  const evalOSI = interviewerService.evaluateAnswer(osiStudentAns, qOSI);
  console.log("Eval J (OSI routing answer):", evalOSI);
  assert(evalOSI.matchedConcepts.length === 1, "OSI answer matches network layer");
  assert(evalOSI.matchedConcepts[0] === 'network layer', "Matched concept is 'network layer'");
  assert(evalOSI.missingConcepts.length === 0, "No missing concepts");
  assert(evalOSI.level === 'STRONG', "OSI answer is evaluated as STRONG");
  assert(evalOSI.score === 5, "OSI answer scores 5/5 for complete single-concept demonstration");
  assert(evalOSI.reason.includes("1 core concept"), "Reason specifies 1 core concept");

  console.log(`\n==================================================`);
  console.log(`ALL REGRESSION TESTS PASSED! (${passed}/${total} assertions)`);
  console.log(`==================================================\n`);
}

runRegressionTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Regression test execution failed:", err);
    process.exit(1);
  });
