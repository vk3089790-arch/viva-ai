import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import { Question, VivaSession, VivaTurn } from './lib/types';

async function runTestSuite() {
  console.log("==================================================================");
  console.log("RUNNING VIVAAI FINAL POLISH & CALIBRATION TEST SUITE");
  console.log("==================================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: unknown, desc: string) {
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
  // SECTION 1: VALIDATE SCORE CALIBRATION ON CORE DOMAIN QUESTIONS
  // =========================================================================
  console.log("\n--- SECTION 1: Validate Score Calibration ---");

  // 1. Process / Thread: both memory isolation and shared thread resources
  console.log("\n[1.1] Process / Thread: Memory isolation and shared thread resources");
  const qProc = questionBank.find(q => q.id === 'os-1')!;
  const procBothAns = "A process has memory isolation with its own address space, while threads within the process share memory and resources.";
  const evalProcBoth = interviewerService.evaluateAnswer(procBothAns, qProc);
  console.log("Process Isolation & Shared Eval:", evalProcBoth);
  assert(evalProcBoth.matchedConcepts.includes('process has its own memory space'), "Recognizes memory isolation");
  assert(evalProcBoth.matchedConcepts.includes('threads share memory/resources'), "Recognizes shared thread resources");
  assert(evalProcBoth.level === 'PARTIAL' || evalProcBoth.level === 'STRONG', "Scores credit for stated depth");

  // 2. Virtual Memory: Distinguish address space, paging, page faults, disk-backed memory, physical RAM limits
  console.log("\n[1.2] Virtual Memory Concept Distinctions");
  const qVM = questionBank.find(q => q.id === 'os-3')!;
  
  // Full answer with all aspects
  const vmComprehensive = "Virtual memory provides a virtual address space using paging and page tables. It uses secondary storage and disk-backed memory as an extension of RAM. When pages are not in physical RAM, page faults trigger demand paging to solve physical RAM limitations.";
  const evalVMComp = interviewerService.evaluateAnswer(vmComprehensive, qVM);
  console.log("VM Comprehensive Eval:", evalVMComp);
  assert(evalVMComp.matchedConcepts.includes('uses disk as extension of ram'), "Recognizes virtual address space & disk-backed paging");
  assert(evalVMComp.matchedConcepts.includes('page faults'), "Recognizes page faults & demand paging");
  assert(evalVMComp.matchedConcepts.includes('solves physical memory limits'), "Recognizes solving physical RAM limitations");
  assert(evalVMComp.level === 'STRONG', "Comprehensive answer is STRONG");
  assert(evalVMComp.score === 5, "Comprehensive VM answer scores 5/5");

  // Incomplete answer that ONLY mentions page faults without physical RAM limits or disk extension
  const vmOnlyFaults = "In virtual memory when a requested address is not in memory, a page fault occurs.";
  const evalVMOnlyFaults = interviewerService.evaluateAnswer(vmOnlyFaults, qVM);
  console.log("VM Only Faults Eval:", evalVMOnlyFaults);
  assert(evalVMOnlyFaults.matchedConcepts.length === 1, "Only page faults matched");
  assert(evalVMOnlyFaults.missingConcepts.includes('solves physical memory limits'), "Identifies missing physical RAM limitation concept");
  assert(evalVMOnlyFaults.score < 5, "Answer missing physical memory limitation cannot score 5/5");

  // 3. BST: Tree ordering vs average O(log n) vs worst-case O(n)
  console.log("\n[1.3] BST: Tree ordering and search complexity");
  const qBST = questionBank.find(q => q.id === 'ds-1')!;
  
  // Complete answer with tree ordering and average search complexity
  const bstComplete = "A binary search tree maintains tree ordering where left child is smaller and right child is greater. Its average search time complexity is O(log n), but in worst-case skewed trees it degrades to O(n).";
  const evalBST = interviewerService.evaluateAnswer(bstComplete, qBST);
  console.log("BST Complete Eval:", evalBST);
  assert(evalBST.matchedConcepts.includes('Left smaller / Right greater'), "Recognizes tree ordering (left smaller, right greater)");
  assert(evalBST.matchedConcepts.includes('Average search O(log n)'), "Recognizes average search O(log n)");
  assert(evalBST.score === 5, "Complete BST answer scores 5/5");

  // Incomplete answer mentioning only tree ordering, missing complexity
  const bstOnlyOrder = "A BST is a binary tree where left subtree has smaller values and right subtree has greater values.";
  const evalBSTOnlyOrder = interviewerService.evaluateAnswer(bstOnlyOrder, qBST);
  console.log("BST Only Order Eval:", evalBSTOnlyOrder);
  assert(evalBSTOnlyOrder.matchedConcepts.includes('Left smaller / Right greater'), "Matches ordering");
  assert(evalBSTOnlyOrder.missingConcepts.includes('Average search O(log n)'), "Distinguishes that O(log n) is missing");
  assert(evalBSTOnlyOrder.level === 'PARTIAL', "Missing average search complexity reduces level to PARTIAL, NOT STRONG");
  assert(evalBSTOnlyOrder.score <= 3, "Missing average search complexity reduces score appropriately (score <= 3)");
  assert(evalBSTOnlyOrder.score < 5, "Missing complexity does not award 5/5");

  // 4. OOP: Do NOT award full marks for merely naming grouped concepts without separate evidence
  console.log("\n[1.4] OOP: Requiring separate evidence for overloading vs overriding");
  const qOOP = questionBank.find(q => q.id === 'oop-1')!;
  
  // Merely reciting the prompt words without evidence
  const oopTautology = "Compile-time polymorphism and run-time polymorphism are the two forms of polymorphism in object oriented programming.";
  const evalOOPTautology = interviewerService.evaluateAnswer(oopTautology, qOOP);
  console.log("OOP Tautology Eval:", evalOOPTautology);
  assert(evalOOPTautology.matchedConcepts.length === 0, "Does NOT match concepts for merely echoing question terms");
  assert(evalOOPTautology.score < 5, "Does NOT award full marks for merely naming categories without evidence");

  // General definition of polymorphism without overloading/overriding: RELEVANT and PARTIAL/WEAK, NOT OFF_TOPIC
  const oopDefOnly = "In object oriented programming, polymorphism means many forms, where a single interface can represent different underlying forms or behaviors.";
  const evalOOPDefOnly = interviewerService.evaluateAnswer(oopDefOnly, qOOP);
  console.log("OOP General Definition Eval:", evalOOPDefOnly);
  assert(evalOOPDefOnly.relevance === 'RELEVANT', "General polymorphism definition is classified as RELEVANT, not OFF_TOPIC");
  assert(evalOOPDefOnly.disposition === 'ANSWERED', "General polymorphism definition disposition is ANSWERED");
  assert(evalOOPDefOnly.level === 'PARTIAL' || evalOOPDefOnly.level === 'WEAK', "General polymorphism definition scored PARTIAL or WEAK");
  assert(evalOOPDefOnly.score >= 1 && evalOOPDefOnly.score <= 3, "General polymorphism definition receives credit (score 1-3, not 0)");

  // Another formulation using OOP acronym:
  const oopAcronymDef = "In OOP, it means that a single interface can represent different underlying implementations.";
  const evalOOPAcronymDef = interviewerService.evaluateAnswer(oopAcronymDef, qOOP);
  console.log("OOP Acronym Definition Eval:", evalOOPAcronymDef);
  assert(evalOOPAcronymDef.relevance === 'RELEVANT', "OOP acronym answer is classified as RELEVANT");
  assert(evalOOPAcronymDef.disposition === 'ANSWERED', "OOP acronym answer disposition is ANSWERED");
  assert(evalOOPAcronymDef.score > 0, "OOP acronym answer receives positive score");

  // Stating concrete evidence: method overloading (compile-time) and method overriding (run-time)
  const oopEvidence = "Compile-time polymorphism is achieved through method overloading or static binding, while run-time polymorphism is achieved through method overriding or dynamic binding.";
  const evalOOPEvidence = interviewerService.evaluateAnswer(oopEvidence, qOOP);
  console.log("OOP Evidence Eval:", evalOOPEvidence);
  assert(evalOOPEvidence.matchedConcepts.includes('compile-time is method overloading'), "Matches method overloading evidence");
  assert(evalOOPEvidence.matchedConcepts.includes('run-time is method overriding'), "Matches method overriding evidence");
  assert(evalOOPEvidence.score === 5, "Awards full credit when separate evidence is demonstrated");

  // Stating only method overloading (1 concept out of 2)
  const oopOnlyOverloading = "Compile-time polymorphism happens when multiple methods have the same name with different parameters, which is method overloading.";
  const evalOOPPartial = interviewerService.evaluateAnswer(oopOnlyOverloading, qOOP);
  console.log("OOP Partial Eval:", evalOOPPartial);
  assert(evalOOPPartial.matchedConcepts.length === 1, "Only method overloading matched");
  assert(evalOOPPartial.level === 'PARTIAL', "Level is PARTIAL");
  assert(evalOOPPartial.score === 3, "Score is 3/5, strictly less than 5/5");

  // 5. Hash-table chaining collision resolution
  console.log("\n[1.5] Hash-table chaining collision resolution");
  const qHash = questionBank.find(q => q.id === 'ds-2')!;
  const chainingAns = "elements with the same index are stored in a linked list";
  const evalChaining = interviewerService.evaluateAnswer(chainingAns, qHash);
  console.log("Hash Chaining Eval:", evalChaining);
  assert(evalChaining.matchedConcepts.includes('collision resolution using chaining'), "Recognizes equivalent wording as covering collision resolution using chaining");
  assert(evalChaining.matchedConcepts.includes('elements map to same index'), "Recognizes elements mapping to same index");
  assert(evalChaining.level === 'STRONG', "Chaining answer is evaluated as STRONG");
  assert(evalChaining.score === 5, "Chaining answer scores 5/5");
  assert(evalChaining.relevance === 'RELEVANT', "Chaining answer is RELEVANT");

  // 6. Hindi-English mixed answers (Hinglish)
  console.log("\n[1.6] Hindi-English mixed answers");
  const hinglishProcAns = "Process ek running program hota hai jisme own memory space hoti hai, aur thread lightweight unit of execution hota hai jo memory share karta hai.";
  const evalHinglishProc = interviewerService.evaluateAnswer(hinglishProcAns, qProc);
  console.log("Hinglish Process Eval:", evalHinglishProc);
  assert(evalHinglishProc.matchedConcepts.includes('process is a program in execution'), "Hinglish: matches running program");
  assert(evalHinglishProc.matchedConcepts.includes('process has its own memory space'), "Hinglish: matches own memory space");
  assert(evalHinglishProc.matchedConcepts.includes('thread is a lightweight unit of execution'), "Hinglish: matches lightweight unit of execution");
  assert(evalHinglishProc.matchedConcepts.includes('threads share memory/resources'), "Hinglish: matches memory share");
  assert(evalHinglishProc.level === 'STRONG', "Hinglish technical answer evaluates as STRONG");
  assert(evalHinglishProc.score === 5, "Hinglish complete answer scores 5/5");

  const hinglishOSIAns = "Routing ke liye OSI model ka network layer responsible hota hai jo packets route karta hai.";
  const evalHinglishOSI = interviewerService.evaluateAnswer(hinglishOSIAns, questionBank.find(q => q.id === 'cn-1')!);
  console.log("Hinglish OSI Eval:", evalHinglishOSI);
  assert(evalHinglishOSI.matchedConcepts.includes('network layer'), "Hinglish: matches network layer");
  assert(evalHinglishOSI.score === 5, "Hinglish OSI answer scores 5/5");

  // 7. Genuinely off-topic answers and explicit skip requests
  console.log("\n[1.7] Genuinely off-topic answers and explicit skip requests");
  const lyricsAns = "Never gonna give you up never gonna let you down never gonna run around and desert you";
  const evalLyrics = interviewerService.evaluateAnswer(lyricsAns, qProc);
  assert(evalLyrics.disposition === 'OFF_TOPIC', "Song lyrics disposition is OFF_TOPIC");
  assert(evalLyrics.relevance === 'OFF_TOPIC', "Song lyrics relevance is OFF_TOPIC");
  assert(evalLyrics.score === 0, "Song lyrics score is 0");

  const bioAns = "Photosynthesis in green plants converts sunlight and carbon dioxide into glucose and chemical energy.";
  const evalBio = interviewerService.evaluateAnswer(bioAns, qOOP);
  assert(evalBio.disposition === 'OFF_TOPIC', "Biology answer to OOP question is OFF_TOPIC");
  assert(evalBio.relevance === 'OFF_TOPIC', "Biology answer relevance is OFF_TOPIC");
  assert(evalBio.score === 0, "Biology answer score is 0");

  const skipAns = "I don't know the answer to this question, please skip to the next one.";
  const evalSkip = interviewerService.evaluateAnswer(skipAns, qProc);
  assert(evalSkip.disposition === 'SKIPPED', "Skip request disposition is SKIPPED");
  assert(evalSkip.score === 0, "Skip request score is 0");

  // =========================================================================
  // SECTION 2: AUDIT QUESTION AND FEEDBACK SEQUENCE
  // =========================================================================
  console.log("\n--- SECTION 2: Audit Question and Feedback Sequence ---");

  // 2.1 Partial answer gets at most the configured follow-up allowance (depth <= 1)
  console.log("\n[2.1] Follow-up allowance limit");
  const turn1: VivaTurn = {
    id: "turn-seq-1",
    question: qProc, // depth = 0
    answer: {
      text: "A process is a program.",
      evaluation: {
        level: 'PARTIAL',
        score: 2,
        matchedConcepts: ['process is a program in execution'],
        missingConcepts: ['process has its own memory space', 'thread is a lightweight unit of execution', 'threads share memory/resources'],
        reason: 'Partial answer',
        relevance: 'RELEVANT',
        disposition: 'ANSWERED'
      }
    },
    timestamp: Date.now()
  };

  const followUp1 = await interviewerService.generateNextQuestion('FUNDAMENTALS', [turn1], questionBank, turn1);
  assert(followUp1 !== null, "Follow-up question 1 generated for initial partial answer");
  assert(followUp1!.isFollowUp === true, "isFollowUp is true for depth 1");
  assert(followUp1!.followUpDepth === 1, "followUpDepth is 1");
  assert(followUp1!.feedback !== undefined, "Follow-up question includes feedback");
  assert(followUp1!.feedback!.includes("You are on the right track"), "Feedback refers to student effort on Operating Systems");

  // Now student gives another PARTIAL answer to followUp1 (which has followUpDepth = 1)
  const turn2: VivaTurn = {
    id: "turn-seq-2",
    question: followUp1!, // depth = 1
    answer: {
      text: "OS does CPU scheduling.",
      evaluation: {
        level: 'PARTIAL',
        score: 3,
        matchedConcepts: ['process management / CPU scheduling'],
        missingConcepts: ['memory management'],
        reason: 'Partial answer',
        relevance: 'RELEVANT',
        disposition: 'ANSWERED'
      }
    },
    timestamp: Date.now()
  };

  const followUp2 = await interviewerService.generateNextQuestion('DEPTH', [turn1, turn2], questionBank, turn2);
  assert(followUp2 !== null, "Next question generated after depth 1 follow-up");
  assert(followUp2!.isFollowUp === false, "Does NOT exceed follow-up depth allowance; transitions to new question");
  assert(followUp2!.id !== followUp1!.id, "New question has different ID");
  assert(followUp2!.topic !== followUp1!.topic, "Transitions to new approved topic");

  // 2.2 No question repeats within a session
  console.log("\n[2.2] No question repeats within a session");
  const usedQuestionsSession: VivaTurn[] = [
    turn1,
    turn2,
    {
      id: "turn-seq-3",
      question: questionBank.find(q => q.id === 'dbms-1')!,
      answer: { text: "2NF and 3NF answer", evaluation: { level: 'STRONG', score: 5, matchedConcepts: [], missingConcepts: [], reason: '', relevance: 'RELEVANT' } },
      timestamp: Date.now()
    }
  ];
  const nextUniqueQ = await interviewerService.generateNextQuestion('DEPTH', usedQuestionsSession, questionBank, usedQuestionsSession[2]);
  assert(nextUniqueQ !== null, "Next question returned");
  const previousIds = usedQuestionsSession.map(t => t.question.id);
  assert(!previousIds.includes(nextUniqueQ!.id), "Next question ID has not appeared before in the session");

  // 2.3 Single turn creation and score evidence record
  console.log("\n[2.3] Single turn creation and score evidence audit");
  const auditSession: VivaSession = {
    id: "sess-audit-1",
    studentId: "student-audit",
    startTime: Date.now(),
    currentPhase: "COMPLETE",
    transcript: [],
    turns: [turn1, turn2]
  };
  const finalScore = scoringService.calculateFinalScore(auditSession);
  assert(typeof finalScore.totalScore === 'number', "Final score calculated");
  // Verify each rubric evidence matches turn count
  assert(finalScore.conceptualUnderstanding.evidence.length > 0, "Has conceptual understanding evidence");
  assert(finalScore.depthAndReasoning.evidence.length <= 2, "Evidence capped to pertinent turns without duplication");

  // =========================================================================
  // SECTION 3: STALE ERROR CLEARING & ASYNC LIFECYCLE CONTROLLER
  // =========================================================================
  console.log("\n--- SECTION 3: Stale Error Clearing & Async Submission Safety ---");

  class LifecycleCoordinator {
    micState: 'READY' | 'AI_SPEAKING' | 'LISTENING' | 'PROCESSING' = 'READY';
    finalTranscript = '';
    interimTranscript = '';
    isSubmitting = false;
    intentionalStop = false;
    error = '';
    currentQuestionObj: Question = qProc;
    ttsSpokenQuestionIds: string[] = [];
    session: VivaSession = {
      id: 'sess-coord',
      studentId: 'student-coord',
      startTime: Date.now(),
      currentPhase: 'FUNDAMENTALS',
      transcript: [],
      turns: []
    };

    setMicState(state: 'READY' | 'AI_SPEAKING' | 'LISTENING' | 'PROCESSING') {
      this.micState = state;
    }

    startListening() {
      // Clear error on fresh recording start
      this.error = '';
      this.intentionalStop = false;
      this.setMicState('LISTENING');
    }

    onQuestionChanged(newQ: Question) {
      this.currentQuestionObj = newQ;
      // Clear stale error when active question changes
      this.error = '';
      this.triggerTTS(newQ);
    }

    simulateSpeech(text: string) {
      this.finalTranscript = text;
    }

    async stopListeningAndSubmit(): Promise<boolean> {
      if (this.isSubmitting || (this.session.currentPhase as string) === 'COMPLETE') return false;
      this.isSubmitting = true;
      // Immediate reset prevents async onend from double-submitting
      this.intentionalStop = false;
      this.setMicState('PROCESSING');

      const completeTranscript = (this.finalTranscript + ' ' + this.interimTranscript).trim();
      const isSkip = interviewerService.isSkipResponse(completeTranscript);
      if (completeTranscript.length < 3 || (!isSkip && completeTranscript.length < 4)) {
        this.error = "No answer detected. Please click the microphone and speak your answer before submitting.";
        this.setMicState('READY');
        this.isSubmitting = false;
        return false;
      }

      this.error = '';

      try {
        const evaluation = interviewerService.evaluateAnswer(completeTranscript, this.currentQuestionObj);
        const currentTurn: VivaTurn = {
          id: `turn-${Date.now()}`,
          question: this.currentQuestionObj,
          answer: { text: completeTranscript, evaluation },
          timestamp: Date.now()
        };
        this.session.turns.push(currentTurn);

        const nextQ = await interviewerService.generateNextQuestion(
          this.session.currentPhase,
          this.session.turns,
          questionBank,
          currentTurn
        );

        if (nextQ) {
          this.onQuestionChanged(nextQ);
        }
        return true;
      } finally {
        this.finalTranscript = '';
        this.interimTranscript = '';
        this.isSubmitting = false;
        if ((this.session.currentPhase as string) !== 'COMPLETE') {
          this.setMicState('READY');
        }
      }
    }

    // Simulates late asynchronous recognition.onend event
    handleLateAsyncOnEnd() {
      if (this.intentionalStop) {
        this.intentionalStop = false;
        this.stopListeningAndSubmit();
      }
      // If intentionalStop was already cleared by submitAnswer, this does nothing
    }

    triggerTTS(question: Question) {
      if (this.ttsSpokenQuestionIds.includes(question.id)) {
        return; // Exactly once
      }
      this.ttsSpokenQuestionIds.push(question.id);
    }
  }

  const coord = new LifecycleCoordinator();

  // Test 3.1: Empty submission sets genuine warning
  console.log("\n[3.1] Genuine warning on empty submission");
  coord.startListening();
  coord.simulateSpeech(""); // Empty
  await coord.stopListeningAndSubmit();
  assert(coord.error.includes("No answer detected"), "Warning is set when genuinely relevant to empty submission");
  assert(coord.micState === 'READY', "Returns to READY state");

  // Test 3.2: Starting a fresh recording clears the warning
  console.log("\n[3.2] Starting fresh recording clears the warning");
  coord.startListening();
  assert(coord.error === "", "Warning cleared when student starts fresh recording");
  assert(coord.micState === 'LISTENING', "Microphone is LISTENING");

  // Test 3.3: Complete submission advances question and clears warning
  console.log("\n[3.3] Advancing question clears warning and speaks new question exactly once");
  coord.simulateSpeech("A process is a program in execution with its own memory space, while threads share memory.");
  const initialQ = coord.currentQuestionObj.id;
  await coord.stopListeningAndSubmit();

  const newQ = coord.currentQuestionObj.id;
  assert(newQ !== initialQ, "Active question advanced to next question");
  assert(coord.error === "", "Old submission warning is cleared on new question");
  assert(coord.ttsSpokenQuestionIds.includes(newQ), "New question sent to TTS");
  assert(coord.ttsSpokenQuestionIds.filter(id => id === newQ).length === 1, "New question spoken exactly once");

  // Test 3.4: Asynchronous recognition.onend after question switch does NOT restore obsolete warning
  console.log("\n[3.4] Late onend event does not restore obsolete warning on new question");
  coord.handleLateAsyncOnEnd();
  assert(coord.error === "", "Error remains empty; late onend did not trigger phantom empty submit");
  assert(coord.micState === 'READY', "Remains READY for next question");

  console.log("\n==================================================================");
  console.log(`ALL TESTS PASSED! (${passed}/${total} assertions)`);
  console.log("==================================================================");
}

runTestSuite()
  .then(() => process.exit(0))
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
