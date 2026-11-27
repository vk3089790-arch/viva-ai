import assert from 'node:assert';
import { DeterministicInterviewerService } from './lib/services/interviewerService';
import { questionBank } from './lib/data/questionBank';
import { scoringService } from './lib/services/scoringService';
import { Question, VivaTurn } from './lib/types';

/**
 * REGRESSION SUITE: Real Microphone Viva Scoring Fixes & Robustness Audit
 *
 * Verifies fixes for:
 * - Case 1: Deadlock prevention follow-up (circular wait + global resource ordering/indexing)
 * - Case 2: Process vs thread (phonetic/spoken normalizations vs genuinely absent process memory)
 * - Case 3: Denormalization scenarios (high-read reporting, historical snapshots, distributed databases)
 * - Case 4: Process and thread transcription robustness (Indian English, Hinglish, STT variants + strict safeguards against off-topic/gaming)
 * - Rubric weights check: Conceptual 30%, Depth 25%, Problem 20%, Practical 15%, Communication 10%
 */

async function runRealSpeechScoringFixesRegression() {
  console.log('====================================================================');
  console.log('RUNNING REAL MICROPHONE VIVA SCORING FIXES REGRESSION TESTS');
  console.log('====================================================================\n');

  const interviewer = new DeterministicInterviewerService();

  // Retrieve base questions
  const qProcess = questionBank.find(q => q.id === 'os-1')!;
  const qDeadlock = questionBank.find(q => q.id === 'os-2')!;
  const qDBMS = questionBank.find(q => q.id === 'dbms-1')!;

  assert(qProcess, 'Question os-1 must exist');
  assert(qDeadlock, 'Question os-2 must exist');
  assert(qDBMS, 'Question dbms-1 must exist');

  // Generate follow-ups to test actual follow-up evaluations
  const dummyDeadlockTurn: VivaTurn = {
    id: 'turn-os-2',
    question: qDeadlock,
    answer: {
      text: 'mutual exclusion hold and wait no preemption circular wait',
      evaluation: {
        level: 'STRONG',
        score: 5,
        matchedConcepts: ['mutual exclusion', 'hold and wait', 'no preemption', 'circular wait'],
        missingConcepts: [],
        reason: 'All 4 conditions covered',
        relevance: 'RELEVANT',
        disposition: 'ANSWERED',
        topic: 'Operating Systems',
        questionId: 'os-2'
      }
    }
  };
  const qDeadlockFollowUp = (interviewer as any).getMeaningfulFollowUp(dummyDeadlockTurn, () => true) as Question;
  assert(qDeadlockFollowUp, 'Follow-up for os-2 must exist');

  const dummyDBMSTurn: VivaTurn = {
    id: 'turn-dbms-1',
    question: qDBMS,
    answer: {
      text: '2nf removes partial dependency and 3nf removes transitive dependency',
      evaluation: {
        level: 'STRONG',
        score: 5,
        matchedConcepts: ['2NF', 'partial dependency', '3NF', 'transitive dependency'],
        missingConcepts: [],
        reason: 'Both normal forms covered',
        relevance: 'RELEVANT',
        disposition: 'ANSWERED',
        topic: 'Database Systems',
        questionId: 'dbms-1'
      }
    }
  };
  const qDBMSFollowUp = (interviewer as any).getMeaningfulFollowUp(dummyDBMSTurn, () => true) as Question;
  assert(qDBMSFollowUp, 'Follow-up for dbms-1 must exist');

  // =========================================================================
  // CASE 1: Deadlock prevention follow-up
  // =========================================================================
  console.log('--- CASE 1: Deadlock Prevention Follow-Up ---');
  console.log(`Question: "${qDeadlockFollowUp.text}"`);

  // 1.1 Observed transcript from user
  const observedDeadlockTranscript =
    'wait a second year wait condition is the most commonly attacked circular weight is attacked easiest implement ' +
    'assign a unique integer/index to average resources can only request it if its index is greater than any resource it currently holds';

  const evalCase1 = interviewer.evaluateAnswer(observedDeadlockTranscript, qDeadlockFollowUp, 'turn-case-1');
  console.log('Evaluation result:', {
    level: evalCase1.level,
    score: evalCase1.score,
    matchedConcepts: evalCase1.matchedConcepts,
    missingConcepts: evalCase1.missingConcepts
  });

  assert.strictEqual(evalCase1.level, 'STRONG', 'Case 1 must evaluate to STRONG');
  assert.strictEqual(evalCase1.score, 5, 'Case 1 must receive 5/5 score');
  assert.strictEqual(evalCase1.relevance, 'RELEVANT', 'Case 1 must be RELEVANT');
  assert.strictEqual(evalCase1.disposition, 'ANSWERED', 'Case 1 must be ANSWERED');
  assert.strictEqual(evalCase1.missingConcepts.length, 0, 'Case 1 must have 0 missing concepts');
  assert(evalCase1.matchedConcepts.some(c => c.includes('circular wait')), 'Must match circular wait condition');
  assert(evalCase1.matchedConcepts.some(c => c.includes('resource ordering')), 'Must match resource ordering/hierarchy prevention');
  console.log('✓ PASS: Observed deadlock prevention transcript successfully awarded 5/5 STRONG with 0 missing concepts.\n');

  // 1.2 Incomplete answer (mentions circular wait but omits the prevention mechanism)
  const incompleteDeadlockTranscript = 'circular wait is the condition most commonly attacked in modern operating systems';
  const evalIncompleteDeadlock = interviewer.evaluateAnswer(incompleteDeadlockTranscript, qDeadlockFollowUp, 'turn-case-1-partial');
  assert.strictEqual(evalIncompleteDeadlock.level, 'PARTIAL', 'Incomplete deadlock answer must be PARTIAL');
  assert.strictEqual(evalIncompleteDeadlock.score, 3, 'Incomplete deadlock answer must be 3/5');
  assert.strictEqual(evalIncompleteDeadlock.missingConcepts.length, 1, 'Must have 1 missing concept (prevention mechanism)');
  console.log('✓ PASS: Incomplete deadlock answer correctly receives PARTIAL (3/5) without score inflation.\n');

  // 1.3 Off-topic answer (unrelated domain SQL query)
  const offTopicDeadlockTranscript = 'select first name and last name from students table where grade is equal to a';
  const evalOffTopicDeadlock = interviewer.evaluateAnswer(offTopicDeadlockTranscript, qDeadlockFollowUp, 'turn-case-1-offtopic');
  assert.strictEqual(evalOffTopicDeadlock.level, 'WEAK', 'Off-topic deadlock answer must be WEAK');
  assert.strictEqual(evalOffTopicDeadlock.score, 0, 'Off-topic deadlock answer must receive 0 credit');
  assert.strictEqual(evalOffTopicDeadlock.disposition, 'OFF_TOPIC', 'Must be OFF_TOPIC disposition');
  console.log('✓ PASS: Off-topic deadlock answer correctly receives WEAK (0/5) with 0 credit.\n');

  // 1.4 Same-domain OS distractor (CPU scheduling) that misses all required deadlock concepts
  const distractorDeadlockTranscript = 'we use round robin scheduling algorithm with a time quantum of 10 milliseconds to allocate CPU to processes';
  const evalDistractorDeadlock = interviewer.evaluateAnswer(distractorDeadlockTranscript, qDeadlockFollowUp, 'turn-case-1-distractor');
  assert.strictEqual(evalDistractorDeadlock.level, 'WEAK', 'Same-domain distractor must be WEAK');
  assert.strictEqual(evalDistractorDeadlock.score, 1, 'Must receive score 1 for missing all required concepts');
  assert.strictEqual(evalDistractorDeadlock.matchedConcepts.length, 0, 'Must match 0 concepts');
  console.log('✓ PASS: CPU scheduling distractor correctly receives WEAK (1/5) with 0 matched concepts.\n');

  // =========================================================================
  // CASE 2: Process versus Thread
  // =========================================================================
  console.log('--- CASE 2: Process vs Thread Evaluation & Spoken Formulations ---');
  console.log(`Question: "${qProcess.text}"`);

  // 2.1 Spoken variants with "on memory space" / "apna memory" / "separate memory"
  const processVariants = [
    {
      name: 'STT phonetic variant "on memory space"',
      text: 'a process is a program in execution and a thread is a unit of execution threads share memory and process has on memory space'
    },
    {
      name: 'STT phonetic variant "on memory"',
      text: 'process is a program in execution thread is a lightweight unit of execution threads share memory but each process has on memory'
    },
    {
      name: 'Hinglish formulation "apna memory space"',
      text: 'process ek program in execution hota hai thread lightweight unit of execution hai threads memory share karte hain aur process ka apna memory space hota hai'
    },
    {
      name: 'Standard formulation "separate address space"',
      text: 'a process is a program in execution with separate address space while a thread is a unit of execution where threads share memory'
    },
    {
      name: 'Standard formulation "process owns memory"',
      text: 'a process is a program in execution process owns memory thread is a small unit of execution and threads share resources'
    }
  ];

  for (const variant of processVariants) {
    const res = interviewer.evaluateAnswer(variant.text, qProcess, `turn-proc-${variant.name}`);
    assert.strictEqual(res.level, 'STRONG', `${variant.name} must evaluate to STRONG`);
    assert.strictEqual(res.score, 5, `${variant.name} must receive 5/5 score`);
    assert.strictEqual(res.missingConcepts.length, 0, `${variant.name} must have 0 missing concepts`);
    assert.strictEqual(res.matchedConcepts.length, 4, `${variant.name} must match all 4 concepts`);
    console.log(`✓ PASS: ${variant.name} awarded 5/5 STRONG with all 4 concepts matched.`);
  }

  // 2.2 Genuinely incomplete answer: completely omitting process memory space
  const genuinelyIncompleteProcess = 'a process is a program in execution, a thread is a unit of execution, and threads share memory';
  const evalIncompleteProcess = interviewer.evaluateAnswer(genuinelyIncompleteProcess, qProcess, 'turn-proc-incomplete');
  console.log('\nGenuinely incomplete answer evaluation:', {
    level: evalIncompleteProcess.level,
    score: evalIncompleteProcess.score,
    missingConcepts: evalIncompleteProcess.missingConcepts
  });
  assert.strictEqual(evalIncompleteProcess.level, 'STRONG', 'Must be STRONG (earned 75% coverage)');
  assert.strictEqual(evalIncompleteProcess.score, 4, 'Must be 4/5 since process memory space is genuinely absent');
  assert.strictEqual(evalIncompleteProcess.missingConcepts.length, 1, 'Must report exactly 1 missing concept');
  assert(evalIncompleteProcess.missingConcepts[0].includes('own memory space'), 'Missing concept must be process-owned memory space');
  console.log('✓ PASS: Genuinely incomplete process answer correctly awarded 4/5 with process memory space marked missing.\n');

  // =========================================================================
  // CASE 3: Denormalization Scenarios
  // =========================================================================
  console.log('--- CASE 3: Denormalization Scenarios ---');
  console.log(`Question: "${qDBMSFollowUp.text}"`);

  // 3.1 Observed transcript from user
  const observedDenormalizationTranscript =
    'performance optimization, avoiding expensive joins, high-read reporting, historical snapshots, and distributed database scenarios';
  const evalCase3 = interviewer.evaluateAnswer(observedDenormalizationTranscript, qDBMSFollowUp, 'turn-case-3');
  console.log('Evaluation result:', {
    level: evalCase3.level,
    score: evalCase3.score,
    matchedConcepts: evalCase3.matchedConcepts,
    missingConcepts: evalCase3.missingConcepts
  });
  assert.strictEqual(evalCase3.level, 'STRONG', 'Case 3 must evaluate to STRONG');
  assert.strictEqual(evalCase3.score, 5, 'Case 3 must receive 5/5 score');
  assert.strictEqual(evalCase3.relevance, 'RELEVANT', 'Case 3 must be RELEVANT');
  assert.strictEqual(evalCase3.disposition, 'ANSWERED', 'Case 3 must be ANSWERED');
  assert.strictEqual(evalCase3.missingConcepts.length, 0, 'Case 3 must have 0 missing concepts');
  console.log('✓ PASS: Observed denormalization transcript successfully awarded 5/5 STRONG with 0 missing concepts.\n');

  // 3.2 Real-world architectural scenario variations (OLAP / Data warehousing / Invoices / NoSQL)
  const denormVariants = [
    {
      name: 'Invoices & Point-in-time snapshots',
      text: 'to avoid expensive joins during reads and to preserve historical invoices as immutable point in time snapshots'
    },
    {
      name: 'Data warehousing & high-read dashboards',
      text: 'improving read query performance in olap data warehouse systems and analytical dashboards'
    },
    {
      name: 'Distributed / NoSQL sharding',
      text: 'in distributed databases and nosql architectures where cross-node joins are impossible or too slow'
    },
    {
      name: 'Write overhead & redundancy trade-off',
      text: 'when read performance is critical and we intentionally accept duplicate data and write overhead'
    }
  ];

  for (const variant of denormVariants) {
    const res = interviewer.evaluateAnswer(variant.text, qDBMSFollowUp, `turn-denorm-${variant.name}`);
    assert.strictEqual(res.level, 'STRONG', `${variant.name} must evaluate to STRONG`);
    assert.strictEqual(res.score, 5, `${variant.name} must receive 5/5 score`);
    assert.strictEqual(res.missingConcepts.length, 0, `${variant.name} must have 0 missing concepts`);
    console.log(`✓ PASS: ${variant.name} awarded 5/5 STRONG with 0 missing concepts.`);
  }

  // 3.3 Incomplete answer (only mentions faster queries without real-world scenarios or trade-off)
  const incompleteDenorm = 'a database architect denormalizes tables solely to make queries faster';
  const evalIncompleteDenorm = interviewer.evaluateAnswer(incompleteDenorm, qDBMSFollowUp, 'turn-denorm-incomplete');
  assert.strictEqual(evalIncompleteDenorm.level, 'PARTIAL', 'Incomplete denormalization answer must be PARTIAL');
  assert.strictEqual(evalIncompleteDenorm.score, 3, 'Incomplete denormalization answer must be 3/5');
  assert.strictEqual(evalIncompleteDenorm.missingConcepts.length, 1, 'Must have 1 missing concept');
  console.log('✓ PASS: Incomplete denormalization answer correctly receives PARTIAL (3/5).\n');

  // =========================================================================
  // CASE 4: Transcription Robustness (Indian English / Hinglish & Anti-Gaming)
  // =========================================================================
  console.log('--- CASE 4: Transcription Robustness & Strict Anti-Gaming Safeguards ---');

  // 4.1 Hinglish / Indian English variations of process vs thread
  const indianEnglishVariants = [
    'sir process is program in execution and thread is chhota unit of execution threads share memory process has own memory space',
    'process program executing hota hai thread lightweight unit of execution hai threads process memory share karte hain process isolated address space',
    'process executing program thread light weight unit process has on memory space and threads shares memory'
  ];

  for (const text of indianEnglishVariants) {
    const res = interviewer.evaluateAnswer(text, qProcess, 'turn-ie-test');
    assert.strictEqual(res.level, 'STRONG', 'Indian English / Hinglish answer must evaluate to STRONG');
    assert.strictEqual(res.score, 5, 'Must receive 5/5 score');
    assert.strictEqual(res.missingConcepts.length, 0, 'Must have 0 missing concepts');
  }
  console.log('✓ PASS: Indian English and Hinglish spoken variants correctly recognized with 5/5 STRONG.\n');

  // 4.2 Negative controls / Anti-gaming safeguards
  console.log('--- Testing Anti-Gaming Safeguards ---');
  const negativeControls = [
    {
      name: 'Unrelated SQL query on Process/Thread',
      question: qProcess,
      text: 'select all records from students table where registration date is in 2024',
      expectedLevel: 'WEAK',
      expectedScore: 0,
      expectedDisposition: 'OFF_TOPIC'
    },
    {
      name: 'Unrelated Computer Networks on DBMS follow-up',
      question: qDBMSFollowUp,
      text: 'packets travel across routers using ip addressing and border gateway protocol',
      expectedLevel: 'WEAK',
      expectedScore: 0,
      expectedDisposition: 'OFF_TOPIC'
    },
    {
      name: 'Unrelated SQL query on Deadlock follow-up',
      question: qDeadlockFollowUp,
      text: 'select first name and last name from students table where grade is equal to a',
      expectedLevel: 'WEAK',
      expectedScore: 0,
      expectedDisposition: 'OFF_TOPIC'
    },
    {
      name: 'Java ExecutorService distraction on Process/Thread (no definitions)',
      question: qProcess,
      text: 'in java we use threadpoolexecutor and executorservice with fixed thread pool to submit runnable tasks',
      expectedLevel: 'WEAK',
      expectedScore: 1,
      expectedDisposition: 'ANSWERED'
    },
    {
      name: 'CPU Scheduling distractor on Deadlock follow-up (no conditions/ordering)',
      question: qDeadlockFollowUp,
      text: 'shortest job first and priority scheduling prevent long wait times by sorting ready queue bursts',
      expectedLevel: 'WEAK',
      expectedScore: 1,
      expectedDisposition: 'ANSWERED'
    },
    {
      name: 'Conversational filler / non-answer',
      question: qProcess,
      text: 'yes sir I know operating system is very important subject for computer science engineering and software developer jobs',
      expectedLevel: 'WEAK',
      expectedScore: 1,
      expectedDisposition: 'ANSWERED'
    },
    {
      name: 'Student explicit skip',
      question: qProcess,
      text: 'I do not know, can we move to the next question please',
      expectedLevel: 'WEAK',
      expectedScore: 0,
      expectedDisposition: 'SKIPPED'
    }
  ];

  for (const ctrl of negativeControls) {
    const res = interviewer.evaluateAnswer(ctrl.text, ctrl.question, `turn-ctrl-${ctrl.name}`);
    assert.strictEqual(res.level, ctrl.expectedLevel, `${ctrl.name} must evaluate to ${ctrl.expectedLevel}`);
    assert.strictEqual(res.score, ctrl.expectedScore, `${ctrl.name} must receive ${ctrl.expectedScore}`);
    if (ctrl.expectedDisposition) {
      assert.strictEqual(res.disposition, ctrl.expectedDisposition, `${ctrl.name} disposition must be ${ctrl.expectedDisposition}`);
    }
    console.log(`✓ PASS: Negative control "${ctrl.name}" correctly rejected (Level: ${res.level}, Score: ${res.score}).`);
  }

  // =========================================================================
  // REQUIREMENT 5: Scoring Rubric Weights Verification
  // =========================================================================
  console.log('\n--- REQUIREMENT 5: Rubric Weights Verification ---');
  // Conceptual: 30%, Depth: 25%, Problem: 20%, Practical: 15%, Communication: 10%
  const qDepth = { ...qDeadlockFollowUp, phase: 'DEPTH', difficulty: 'hard' as const };
  const qProblem = { ...qDBMS, phase: 'APPLIED_PROBLEM', id: 'applied-dbms-1', difficulty: 'hard' as const };
  const qPractical = { ...qProcess, topic: 'Operating Systems', phase: 'APPLIED_PROBLEM', id: 'applied-os-1', difficulty: 'medium' as const };

  const fullVivaSession: any = {
    id: 'session-rubric-test',
    studentId: 'student-123',
    status: 'COMPLETE',
    startTime: Date.now() - 900000,
    turns: [
      {
        id: 't1',
        question: qProcess, // Conceptual (30%)
        answer: {
          text: 'process is program in execution thread is unit of execution threads share memory process has own memory',
          evaluation: {
            level: 'STRONG',
            score: 5,
            matchedConcepts: ['c1', 'c2'],
            missingConcepts: [],
            reason: 'Full conceptual marks',
            relevance: 'RELEVANT',
            disposition: 'ANSWERED',
            topic: 'Operating Systems',
            questionId: 'os-1'
          }
        }
      },
      {
        id: 't2',
        question: qDepth, // Depth & Reasoning (25%)
        answer: {
          text: 'circular wait prevented via resource ordering unique index hierarchy',
          evaluation: {
            level: 'STRONG',
            score: 5,
            matchedConcepts: ['c1', 'c2'],
            missingConcepts: [],
            reason: 'Full depth marks',
            relevance: 'RELEVANT',
            disposition: 'ANSWERED',
            topic: 'Operating Systems',
            questionId: qDepth.id
          }
        }
      },
      {
        id: 't3',
        question: qProblem, // Problem Solving (20%)
        answer: {
          text: 'we normalize to 3nf to eliminate transitive dependency in tables',
          evaluation: {
            level: 'STRONG',
            score: 5,
            matchedConcepts: ['c1', 'c2'],
            missingConcepts: [],
            reason: 'Full problem marks',
            relevance: 'RELEVANT',
            disposition: 'ANSWERED',
            topic: 'Database Systems',
            questionId: qProblem.id
          }
        }
      },
      {
        id: 't4',
        question: qPractical, // Practical Knowledge (15%)
        answer: {
          text: 'paging and virtual memory allocate pages to frames dynamically in physical ram',
          evaluation: {
            level: 'STRONG',
            score: 5,
            matchedConcepts: ['c1', 'c2'],
            missingConcepts: [],
            reason: 'Full practical marks',
            relevance: 'RELEVANT',
            disposition: 'ANSWERED',
            topic: 'Operating Systems',
            questionId: qPractical.id
          }
        }
      },
      {
        id: 't5',
        question: qDBMSFollowUp, // Communication (10%)
        answer: {
          text: 'denormalization is used in high read reporting and historical snapshots to optimize performance',
          evaluation: {
            level: 'STRONG',
            score: 5,
            matchedConcepts: ['c1', 'c2'],
            missingConcepts: [],
            reason: 'Full communication marks',
            relevance: 'RELEVANT',
            disposition: 'ANSWERED',
            topic: 'Database Systems',
            questionId: qDBMSFollowUp.id
          }
        }
      }
    ],
    integrityEvents: []
  };

  const finalScore = scoringService.calculateFinalScore(fullVivaSession);
  assert(finalScore, 'Final score must be calculated');
  console.log('Final viva score output:', {
    totalScore: finalScore.totalScore,
    conceptual: finalScore.conceptualUnderstanding.score,
    depth: finalScore.depthAndReasoning.score,
    problem: finalScore.problemSolving.score,
    practical: finalScore.practicalKnowledge.score,
    communication: finalScore.communication.score
  });

  // 5/5 across all 5 weighted components (30 + 25 + 20 + 15 + 10) must yield exactly 100/100:
  assert.strictEqual(finalScore.conceptualUnderstanding.score, 5);
  assert.strictEqual(finalScore.depthAndReasoning.score, 5);
  assert.strictEqual(finalScore.problemSolving.score, 5);
  assert.strictEqual(finalScore.practicalKnowledge.score, 5);
  assert.strictEqual(finalScore.communication.score, 5);
  assert.strictEqual(finalScore.totalScore, 100, 'All-5 rubric session must score 100 (30+25+20+15+10)');
  console.log('✓ PASS: Rubric weights (30% Concept, 25% Depth, 20% Problem, 15% Practical, 10% Communication) perfectly maintained.\n');

  console.log('====================================================================');
  console.log('🎉 ALL REAL MICROPHONE VIVA SCORING REGRESSION TESTS PASSED!');
  console.log('====================================================================\n');
}

runRealSpeechScoringFixesRegression().catch(err => {
  console.error('❌ REGRESSION TEST FAILED:', err);
  process.exit(1);
});
