import assert from 'assert';
import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { VivaSession, VivaTurn, TranscriptSegment, Question } from './lib/types';

/**
 * REGRESSION TEST SUITE: Answer Accumulation Bug & Turn Draft Lifecycle
 *
 * Verifies that:
 * 1. Spoken answers across consecutive turns (process/thread -> deadlock -> virtual memory
 *    -> TCP flow control -> 2NF/3NF -> ACID) remain strictly isolated per turn.
 * 2. Late SpeechRecognition onresult/onend callbacks from previous turns are dropped.
 * 3. The authoritative answer draft resets synchronously when a genuinely new question begins.
 * 4. Submitted text never contains prepended text from earlier turns.
 * 5. Manual edits and typed fallback are preserved without speech chunk overwrite.
 * 6. Turn ID, Question ID, student transcript segment, and evaluation are bound together.
 */

// Simulated authoritative answer draft manager mirroring app/page.tsx
class TurnAnswerDraftManager {
  private activeQuestionId: string | null = null;
  private recognitionQuestionId: string | null = null;
  private currentDraftQuestionId: string | null = null;
  private lastHandledQuestionId: string | null = null;
  private finalTranscript = '';
  private interimTranscript = '';
  private editableAnswer = '';
  private isManuallyEdited = false;
  private isSubmitting = false;
  private micState: 'READY' | 'AI_SPEAKING' | 'LISTENING' | 'PROCESSING' = 'READY';

  public resetAnswerDraftForQuestion(qId: string | null) {
    this.currentDraftQuestionId = qId;
    this.finalTranscript = '';
    this.interimTranscript = '';
    this.editableAnswer = '';
    this.isManuallyEdited = false;
  }

  public setActiveQuestion(q: Question) {
    this.activeQuestionId = q.id;
    if (this.lastHandledQuestionId !== q.id) {
      this.lastHandledQuestionId = q.id;
      this.resetAnswerDraftForQuestion(q.id);
    }
  }

  public startListening(qId: string) {
    if (this.micState === 'AI_SPEAKING' || this.micState === 'PROCESSING') return;
    this.micState = 'LISTENING';
    this.recognitionQuestionId = qId;
  }

  // Simulates speech recognition onresult with exact app/page.tsx guards
  public onRecognitionResult(event: {
    resultQuestionId: string;
    final?: string;
    interim?: string;
  }) {
    if (this.isSubmitting || this.micState === 'PROCESSING' || this.micState === 'AI_SPEAKING') {
      return false; // Dropped
    }
    if (!this.activeQuestionId || this.recognitionQuestionId !== this.activeQuestionId) {
      return false; // Stale dropped
    }
    if (event.resultQuestionId !== this.activeQuestionId) {
      return false; // Stale dropped
    }

    if (event.final) {
      const trimmed = event.final.trim();
      if (trimmed && !this.finalTranscript.endsWith(trimmed)) {
        this.finalTranscript = (this.finalTranscript + ' ' + trimmed).trim();
        if (!this.isManuallyEdited) {
          this.editableAnswer = this.finalTranscript;
        }
      }
    }
    if (event.interim !== undefined) {
      this.interimTranscript = event.interim;
    }
    return true;
  }

  // Simulates speech recognition onend with exact app/page.tsx guards
  public onRecognitionEnd(callbackQuestionId: string) {
    if (this.isSubmitting || this.micState === 'PROCESSING' || this.micState === 'AI_SPEAKING') {
      return false; // Dropped
    }
    if (!this.activeQuestionId || this.recognitionQuestionId !== this.activeQuestionId) {
      return false; // Stale dropped
    }
    if (callbackQuestionId !== this.activeQuestionId) {
      return false; // Stale dropped
    }

    if (this.interimTranscript.trim()) {
      const pending = this.interimTranscript.trim();
      if (!this.finalTranscript.endsWith(pending)) {
        this.finalTranscript = (this.finalTranscript + ' ' + pending).trim();
        if (!this.isManuallyEdited) {
          this.editableAnswer = this.finalTranscript;
        }
      }
      this.interimTranscript = '';
    }
    return true;
  }

  public setManualEdit(text: string) {
    this.isManuallyEdited = true;
    this.editableAnswer = text;
  }

  public prepareSubmission(turns: VivaTurn[]): string {
    this.isSubmitting = true;
    // Abort recognition immediately
    this.recognitionQuestionId = null;
    this.micState = 'PROCESSING';

    // Flush pending interim
    if (this.interimTranscript.trim()) {
      const pending = this.interimTranscript.trim();
      if (!this.finalTranscript.endsWith(pending)) {
        this.finalTranscript = (this.finalTranscript + ' ' + pending).trim();
      }
      this.interimTranscript = '';
    }

    let rawAnswer = (this.editableAnswer.trim() || this.finalTranscript).trim();

    // Stale accumulation protection
    if (turns.length > 0) {
      const lastTurn = turns[turns.length - 1];
      const prevAnswerText = lastTurn?.answer?.text?.trim();
      if (
        prevAnswerText &&
        prevAnswerText.length > 5 &&
        rawAnswer.startsWith(prevAnswerText) &&
        rawAnswer.length > prevAnswerText.length
      ) {
        rawAnswer = rawAnswer.slice(prevAnswerText.length).trim();
      }
    }

    // Reset buffer immediately
    this.resetAnswerDraftForQuestion(null);
    return rawAnswer;
  }

  public finishSubmission(nextQ: Question | null) {
    this.isSubmitting = false;
    this.micState = 'READY';
    if (nextQ) {
      this.setActiveQuestion(nextQ);
    }
  }

  public getFinalTranscript(): string { return this.finalTranscript; }
  public getEditableAnswer(): string { return this.editableAnswer; }
}

async function runRegressionTests() {
  console.log("==================================================================");
  console.log("RUNNING ANSWER ACCUMULATION & TURN ISOLATION REGRESSION TESTS");
  console.log("==================================================================\n");

  const qProcessThread = questionBank.find(q => q.id === 'os-1')!;
  const qDeadlock = questionBank.find(q => q.id === 'os-2')!;
  const qVirtualMemory = questionBank.find(q => q.id === 'os-3')!;
  const qTcp = questionBank.find(q => q.id === 'cn-2')!;
  const q2nf3nf = questionBank.find(q => q.id === 'dbms-1')!;
  const qAcid = questionBank.find(q => q.id === 'dbms-2')!;

  assert(qProcessThread && qDeadlock && qVirtualMemory && qTcp && q2nf3nf && qAcid, "All 6 required viva questions exist in questionBank");

  const answers = [
    {
      turnNum: 1,
      q: qProcessThread,
      spokenText: "A process is an execution unit with its own address space whereas a thread is a lightweight execution unit where threads share memory and resources",
      expectedLevel: 'STRONG'
    },
    {
      turnNum: 2,
      q: qDeadlock,
      spokenText: "Deadlock happens when four conditions are met mutual exclusion hold and wait no preemption and circular wait",
      expectedLevel: 'STRONG'
    },
    {
      turnNum: 3,
      q: qVirtualMemory,
      spokenText: "Virtual memory uses disk as extension of ram and solves physical memory limits through paging and page faults",
      expectedLevel: 'STRONG'
    },
    {
      turnNum: 4,
      q: qTcp,
      spokenText: "TCP handles flow control using the sliding window protocol and receiver window acknowledgment",
      expectedLevel: 'STRONG'
    },
    {
      turnNum: 5,
      q: q2nf3nf,
      spokenText: "Second normal form 2NF eliminates partial dependency while third normal form 3NF eliminates transitive dependency",
      expectedLevel: 'STRONG'
    },
    {
      turnNum: 6,
      q: qAcid,
      spokenText: "ACID properties in database transactions are atomicity consistency isolation and durability",
      expectedLevel: 'STRONG'
    }
  ];

  console.log("--- TEST 1: Consecutive 6-turn viva answering with stale callback rejection ---");
  const draftManager = new TurnAnswerDraftManager();
  const turns: VivaTurn[] = [];
  const transcripts: TranscriptSegment[] = [];

  for (let i = 0; i < answers.length; i++) {
    const item = answers[i];
    const nextItem = answers[i + 1] || null;

    // Set active question
    draftManager.setActiveQuestion(item.q);
    draftManager.startListening(item.q.id);

    // Feed speech in multiple interim and final chunks
    const words = item.spokenText.split(' ');
    const half = Math.floor(words.length / 2);
    const chunk1 = words.slice(0, half).join(' ');
    const chunk2 = words.slice(half).join(' ');

    // Interim chunk
    draftManager.onRecognitionResult({
      resultQuestionId: item.q.id,
      interim: words.slice(0, 3).join(' ')
    });

    // First final chunk
    draftManager.onRecognitionResult({
      resultQuestionId: item.q.id,
      final: chunk1
    });

    // Second final chunk
    draftManager.onRecognitionResult({
      resultQuestionId: item.q.id,
      final: chunk2
    });

    // Submit answer
    const submittedText = draftManager.prepareSubmission(turns);
    const turnId = `turn-${item.turnNum}-${crypto.randomUUID().slice(0, 8)}`;
    const evalResult = interviewerService.evaluateAnswer(submittedText, item.q, turnId);

    const turn: VivaTurn = {
      id: turnId,
      question: item.q,
      answer: {
        text: submittedText,
        evaluation: evalResult
      },
      timestamp: Date.now()
    };
    turns.push(turn);
    transcripts.push({
      id: crypto.randomUUID(),
      speaker: 'STUDENT',
      text: submittedText,
      timestamp: Date.now(),
      turnId
    });

    // SIMULATE LATE ASYNCHRONOUS CALLBACK FROM PREVIOUS QUESTION:
    // Chrome fires delayed onresult / onend for item.q.id after submission!
    const lateResultAccepted = draftManager.onRecognitionResult({
      resultQuestionId: item.q.id,
      final: "LATE STALE BUFFER THAT SHOULD BE DISCARDED"
    });
    assert.strictEqual(lateResultAccepted, false, `Turn ${item.turnNum}: Late onresult callback must be rejected`);

    const lateEndAccepted = draftManager.onRecognitionEnd(item.q.id);
    assert.strictEqual(lateEndAccepted, false, `Turn ${item.turnNum}: Late onend callback must be rejected`);

    draftManager.finishSubmission(nextItem ? nextItem.q : null);

    console.log(`✓ PASS: Turn ${item.turnNum} (${item.q.id}) submitted cleanly`);
  }

  console.log("\n--- TEST 2: Assert no earlier answer text appears in later turns ---");
  for (let i = 0; i < turns.length; i++) {
    const currentTurn = turns[i];
    const currentText = currentTurn.answer!.text;

    // Must strictly equal the spoken text for this turn
    assert.strictEqual(currentText, answers[i].spokenText, `Turn ${i + 1} text must match its own spoken text`);

    // Must not contain answers from any previous turn
    for (let j = 0; j < i; j++) {
      const prevAnswer = answers[j];
      const prevKeyPhrases = prevAnswer.spokenText.split(' ').slice(0, 5).join(' ');
      assert(
        !currentText.includes(prevKeyPhrases),
        `Turn ${i + 1} (${currentTurn.question.id}) MUST NOT contain key phrases from Turn ${j + 1} (${prevAnswer.q.id})`
      );
    }
    console.log(`✓ PASS: Turn ${i + 1} (${currentTurn.question.id}) verified completely free of prior turn answers`);
  }

  console.log("\n--- TEST 3: Specific October 15 reported regressions ---");
  // - Turn 2 (deadlock) contains the process/thread answer.
  const turn2Text = turns[1].answer!.text;
  assert(!turn2Text.toLowerCase().includes('process'), "Turn 2 (deadlock) does NOT contain 'process'");
  assert(!turn2Text.toLowerCase().includes('thread'), "Turn 2 (deadlock) does NOT contain 'thread'");
  assert(!turn2Text.toLowerCase().includes('address space'), "Turn 2 (deadlock) does NOT contain 'address space'");
  console.log("✓ PASS: Turn 2 (deadlock) has zero process/thread answer pollution");

  // - Turn 3 (virtual memory) contains the deadlock answer.
  const turn3Text = turns[2].answer!.text;
  assert(!turn3Text.toLowerCase().includes('deadlock'), "Turn 3 (virtual memory) does NOT contain 'deadlock'");
  assert(!turn3Text.toLowerCase().includes('mutual exclusion'), "Turn 3 (virtual memory) does NOT contain 'mutual exclusion'");
  assert(!turn3Text.toLowerCase().includes('circular wait'), "Turn 3 (virtual memory) does NOT contain 'circular wait'");
  console.log("✓ PASS: Turn 3 (virtual memory) has zero deadlock answer pollution");

  // - Turn 4 (TCP flow control) contains the virtual-memory answer.
  const turn4Text = turns[3].answer!.text;
  assert(!turn4Text.toLowerCase().includes('virtual memory'), "Turn 4 (TCP) does NOT contain 'virtual memory'");
  assert(!turn4Text.toLowerCase().includes('paging'), "Turn 4 (TCP) does NOT contain 'paging'");
  assert(!turn4Text.toLowerCase().includes('page faults'), "Turn 4 (TCP) does NOT contain 'page faults'");
  console.log("✓ PASS: Turn 4 (TCP flow control) has zero virtual memory answer pollution");

  // - Turn 6/7 (ACID properties) contains the previous 2NF/3NF answer.
  const turn6Text = turns[5].answer!.text;
  assert(!turn6Text.toLowerCase().includes('2nf'), "Turn 6 (ACID) does NOT contain '2nf'");
  assert(!turn6Text.toLowerCase().includes('3nf'), "Turn 6 (ACID) does NOT contain '3nf'");
  assert(!turn6Text.toLowerCase().includes('transitive dependency'), "Turn 6 (ACID) does NOT contain 'transitive dependency'");
  assert(!turn6Text.toLowerCase().includes('partial dependency'), "Turn 6 (ACID) does NOT contain 'partial dependency'");
  console.log("✓ PASS: Turn 6 (ACID properties) has zero 2NF/3NF answer pollution");

  console.log("\n--- TEST 4: Typed Fallback & Manual Editing Preservation ---");
  const editManager = new TurnAnswerDraftManager();
  editManager.setActiveQuestion(qProcessThread);
  editManager.startListening(qProcessThread.id);

  // Student speaks partial answer
  editManager.onRecognitionResult({
    resultQuestionId: qProcessThread.id,
    final: "Processes have separate memory"
  });
  assert.strictEqual(editManager.getEditableAnswer(), "Processes have separate memory");

  // Student manually edits textarea
  editManager.setManualEdit("Processes have separate address spaces, whereas threads share memory.");
  assert.strictEqual(editManager.getEditableAnswer(), "Processes have separate address spaces, whereas threads share memory.");

  // Background speech recognition emits another chunk; it MUST NOT overwrite student's manual edit!
  editManager.onRecognitionResult({
    resultQuestionId: qProcessThread.id,
    final: "and threads share memory"
  });
  assert.strictEqual(
    editManager.getEditableAnswer(),
    "Processes have separate address spaces, whereas threads share memory.",
    "Manual edits in textarea must NOT be overwritten by incoming speech chunks"
  );

  const editedSubmitted = editManager.prepareSubmission([]);
  assert.strictEqual(editedSubmitted, "Processes have separate address spaces, whereas threads share memory.");
  console.log("✓ PASS: Manual textarea edits strictly preserved over speech chunks");

  console.log("\n--- TEST 5: Defensive Prefix Stripping if Browser Prepends Prior Turn ---");
  const prefixManager = new TurnAnswerDraftManager();
  prefixManager.setActiveQuestion(qDeadlock);
  prefixManager.startListening(qDeadlock.id);

  // Simulate an adverse browser bug where Turn 1 answer was prepended before Turn 2 answer
  const pollutedTurn2 = `${turns[0].answer!.text} Deadlock occurs when mutual exclusion, hold and wait, no preemption, and circular wait are present.`;
  prefixManager.setManualEdit(pollutedTurn2);

  const cleanStripped = prefixManager.prepareSubmission([turns[0]]);
  assert(
    !cleanStripped.startsWith(turns[0].answer!.text),
    "Prefix stripper must remove the exact prior turn answer prefix"
  );
  assert(
    cleanStripped.startsWith("Deadlock occurs when mutual exclusion"),
    "Stripped result must contain the true current turn answer"
  );
  console.log("✓ PASS: Defensive prefix stripping successfully removes leaked prior turn prefix");

  console.log("\n--- TEST 6: Turn binding, Audit Trail, and Evaluation Integrity ---");
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    const segment = transcripts.find(s => s.turnId === t.id);
    assert(segment, `Turn ${i + 1} must have matching student transcript segment`);
    assert.strictEqual(segment.text, t.answer!.text, `Transcript segment text matches turn answer text`);
    assert.strictEqual(t.answer!.evaluation!.turnId, t.id, `Evaluation turnId matches turn ID`);
    assert.strictEqual(t.answer!.evaluation!.questionId, t.question.id, `Evaluation questionId matches question ID`);
  }
  console.log("✓ PASS: Full audit trail correctly binds turn ID, question ID, student transcript, and evaluation");

  console.log("\n==================================================================");
  console.log("ALL ANSWER ACCUMULATION REGRESSION TESTS PASSED (100% SUCCESS)");
  console.log("==================================================================");
}

runRegressionTests().catch(err => {
  console.error("Test failed:", err);
  process.exit(1);
});
