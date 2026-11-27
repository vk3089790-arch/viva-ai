import assert from 'node:assert';
import { DeterministicInterviewerService } from './lib/services/interviewerService';
import { questionBank } from './lib/data/questionBank';
import { ServerDatabase } from './lib/server/db';
import { VivaTurn, VivaSession } from './lib/types';

async function runDeadlockConceptMatchingRegressionTests() {
  console.log('==================================================================');
  console.log('RUNNING DEADLOCK CONCEPT-MATCHING & NORMALIZATION REGRESSION TESTS');
  console.log('==================================================================\n');

  const interviewerService = new DeterministicInterviewerService();
  const qDeadlock = questionBank.find(q => q.id === 'os-2')!;
  assert(qDeadlock, "Question os-2 (deadlock conditions) must exist in questionBank");

  const qDBMS = questionBank.find(q => q.id === 'dbms-1')!;
  assert(qDBMS, "Question dbms-1 (2NF/3NF) must exist in questionBank");

  // =========================================================================
  // TEST 1: Exact saved transcript from faculty audit
  // =========================================================================
  console.log('--- TEST 1: Exact Saved Transcript from Faculty Audit ---');
  const exactSavedTranscript = 'necessary condition are holden weight circular weight no preemption mutual exclusion';
  const evalExact = interviewerService.evaluateAnswer(exactSavedTranscript, qDeadlock, 'turn-exact-saved');

  console.log('Evaluation:', JSON.stringify(evalExact, null, 2));
  assert.strictEqual(evalExact.level, 'STRONG', 'Must evaluate to STRONG');
  assert.strictEqual(evalExact.score, 5, 'Must award 5/5 score');
  assert.strictEqual(evalExact.relevance, 'RELEVANT', 'Must be RELEVANT');
  assert.strictEqual(evalExact.disposition, 'ANSWERED', 'Must be ANSWERED');
  assert.strictEqual(evalExact.matchedConcepts.length, 4, 'Must match all 4 deadlock concepts');
  assert(evalExact.matchedConcepts.includes('mutual exclusion'), 'Must cover mutual exclusion');
  assert(evalExact.matchedConcepts.includes('hold and wait'), 'Must cover hold and wait');
  assert(evalExact.matchedConcepts.includes('no preemption'), 'Must cover no preemption');
  assert(evalExact.matchedConcepts.includes('circular wait'), 'Must cover circular wait');
  assert.strictEqual(evalExact.missingConcepts.length, 0, 'Must have zero missing concepts');
  console.log('✓ PASS: Exact saved transcript demonstrates all 4 conditions with 5/5 STRONG and 0 missing concepts.\n');

  // =========================================================================
  // TEST 2: Common speech variants of "no preemption" ("no premption", "no pre-emption", etc.)
  // =========================================================================
  console.log('--- TEST 2: Speech Variants of Deadlock Conditions ---');
  const variants = [
    {
      name: '"no premption" STT misspelling',
      text: 'necessary condition are holden weight circular weight no premption mutual exclusion'
    },
    {
      name: '"holding weight" and "circular waiting"',
      text: 'the conditions for deadlock are holding weight circular waiting no preemption and mutual exclusion'
    },
    {
      name: '"hold on wait" and "cannot preempt"',
      text: 'four conditions are hold on wait circular wait cannot preempt and mutual exclusion'
    },
    {
      name: '"hold and weight" and "mutually exclusive"',
      text: 'deadlock requires hold and weight circular weight non preemption mutually exclusive'
    },
    {
      name: 'Hindi/Indian-English phonetic transcript with "no pre-emption"',
      text: 'deadlock four condition first hold and wait second circular wait third no pre-emption fourth mutual exclusion'
    }
  ];

  for (const v of variants) {
    const res = interviewerService.evaluateAnswer(v.text, qDeadlock);
    assert.strictEqual(res.level, 'STRONG', `${v.name} must evaluate to STRONG`);
    assert.strictEqual(res.score, 5, `${v.name} must award 5/5`);
    assert.strictEqual(res.matchedConcepts.length, 4, `${v.name} must match all 4 conditions`);
    assert.strictEqual(res.missingConcepts.length, 0, `${v.name} must have 0 missing concepts`);
    console.log(`✓ PASS: ${v.name} correctly normalized and matched 4/4 concepts.`);
  }
  console.log();

  // =========================================================================
  // TEST 3: Clean typed answer containing all four deadlock conditions
  // =========================================================================
  console.log('--- TEST 3: Clean Typed Answer ---');
  const cleanTyped = 'The four necessary conditions for a deadlock to occur are mutual exclusion, hold and wait, no preemption, and circular wait.';
  const evalClean = interviewerService.evaluateAnswer(cleanTyped, qDeadlock, 'turn-clean-typed');

  assert.strictEqual(evalClean.level, 'STRONG');
  assert.strictEqual(evalClean.score, 5);
  assert.strictEqual(evalClean.matchedConcepts.length, 4);
  assert.strictEqual(evalClean.missingConcepts.length, 0);
  console.log('✓ PASS: Clean typed answer achieves 5/5 with all 4 concepts covered.\n');

  // =========================================================================
  // TEST 4: Partial and absent answers (No free credit for absent concepts)
  // =========================================================================
  console.log('--- TEST 4: Partial & Negative Controls (No Free Credit) ---');
  // Only 2 of 4 concepts mentioned
  const partialAns = 'Deadlock happens when mutual exclusion and hold and wait are both present.';
  const evalPartial = interviewerService.evaluateAnswer(partialAns, qDeadlock);
  assert.strictEqual(evalPartial.level, 'PARTIAL', 'Only 2 concepts must evaluate to PARTIAL');
  assert.strictEqual(evalPartial.score, 3, 'Must score 3/5 for partial depth');
  assert.strictEqual(evalPartial.matchedConcepts.length, 2, 'Must only match 2 concepts');
  assert(evalPartial.matchedConcepts.includes('mutual exclusion'));
  assert(evalPartial.matchedConcepts.includes('hold and wait'));
  assert.strictEqual(evalPartial.missingConcepts.length, 2, 'Must identify 2 missing concepts');
  assert(evalPartial.missingConcepts.includes('no preemption'));
  assert(evalPartial.missingConcepts.includes('circular wait'));
  console.log('✓ PASS: Partial answer receives 3/5 with unmentioned concepts marked missing.');

  // Unrelated answer discussing general weight (Must NOT trigger deadlock replacements outside context)
  const unrelatedText = 'In neural network training we update each weight using gradient descent.';
  const normUnrelated = interviewerService.normalizeQuestionText(unrelatedText);
  assert(normUnrelated.includes('weight'), '"weight" must NOT be converted to "wait" in unrelated answer');
  assert(!normUnrelated.includes('hold and wait'), 'Must NOT invent "hold and wait" in unrelated answer');
  console.log('✓ PASS: Safe context boundaries preserve "weight" without global false replacements.\n');

  // =========================================================================
  // TEST 5: Database persistence and Faculty Audit presentation
  // =========================================================================
  console.log('--- TEST 5: Faculty Audit Persistence & Refresh Verification ---');
  const db = new ServerDatabase(':memory:');
  const auditSessionId = `audit-deadlock-${Date.now()}`;
  const auditTurnId = `turn-deadlock-${Date.now()}`;

  // Evaluate the exact saved transcript
  const freshEval = interviewerService.evaluateAnswer(exactSavedTranscript, qDeadlock, auditTurnId);

  const turn: VivaTurn = {
    id: auditTurnId,
    question: qDeadlock,
    answer: {
      text: exactSavedTranscript,
      evaluation: freshEval
    },
    timestamp: Date.now()
  };

  const auditSession: VivaSession = {
    id: auditSessionId,
    studentId: 'student-deadlock-audit',
    startTime: Date.now() - 30000,
    endTime: Date.now(),
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    turns: [turn],
    transcript: [{ id: 't-1', speaker: 'STUDENT', text: exactSavedTranscript, timestamp: Date.now(), turnId: auditTurnId }],
    integrityEvents: []
  };

  db.saveSession(auditSession);

  // Retrieve via getSession (Faculty view pipeline)
  const retrievedSession = db.getSession(auditSessionId);
  assert(retrievedSession, 'Session must be retrieved from database');
  const retrievedTurn = retrievedSession.turns[0];
  assert(retrievedTurn, 'Turn must be retrieved');
  assert(retrievedTurn.answer?.evaluation, 'Evaluation must be attached');
  assert.strictEqual(retrievedTurn.answer.evaluation.score, 5, 'Persisted score displayed to faculty must be 5/5');
  assert.strictEqual(retrievedTurn.answer.evaluation.level, 'STRONG', 'Persisted level displayed to faculty must be STRONG');
  assert.strictEqual(retrievedTurn.answer.evaluation.matchedConcepts.length, 4, 'Persisted matched concepts must be 4');
  assert.strictEqual(retrievedTurn.answer.evaluation.missingConcepts.length, 0, 'Persisted missing concepts must be 0');
  console.log('✓ PASS: Updated evaluation is accurately persisted and displayed in faculty audit without stale values.\n');

  // =========================================================================
  // TEST 6: 2NF / 3NF pronunciation & phonetic normalization verification
  // =========================================================================
  console.log('--- TEST 6: 2NF / 3NF Justified Speech Aliases ---');
  const speech2NF3NF = 'two enough has no partial dependancy and tree nf has no transitive dependancy';
  const eval2NF3NF = interviewerService.evaluateAnswer(speech2NF3NF, qDBMS, 'turn-speech-dbms');

  console.log('2NF/3NF Evaluation:', JSON.stringify(eval2NF3NF, null, 2));
  assert.strictEqual(eval2NF3NF.level, 'STRONG', 'Speech variants of 2NF/3NF must evaluate to STRONG');
  assert.strictEqual(eval2NF3NF.score, 5, 'Must award 5/5 score');
  assert.strictEqual(eval2NF3NF.matchedConcepts.length, 4, 'Must match 2NF, partial dependency, 3NF, transitive dependency');
  assert(eval2NF3NF.matchedConcepts.includes('2NF'));
  assert(eval2NF3NF.matchedConcepts.includes('partial dependency'));
  assert(eval2NF3NF.matchedConcepts.includes('3NF'));
  assert(eval2NF3NF.matchedConcepts.includes('transitive dependency'));
  assert.strictEqual(eval2NF3NF.missingConcepts.length, 0, 'Zero missing concepts for 2NF/3NF');
  console.log('✓ PASS: Justified 2NF/3NF phonetic variants ("two enough", "tree nf", "dependancy") matched correctly.\n');

  console.log('==================================================================');
  console.log('ALL DEADLOCK CONCEPT-MATCHING REGRESSION TESTS PASSED (100% SUCCESS)');
  console.log('==================================================================');
}

runDeadlockConceptMatchingRegressionTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
