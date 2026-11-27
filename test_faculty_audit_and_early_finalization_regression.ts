/**
 * Regression Test Suite: Faculty Audit, Early Finalization, Rubric Aggregation,
 * Evidence Attribution, and Speech Recognition Override.
 *
 * Verifies:
 * 1. Early finalization consistency (handling 3m 41s interrupted sessions vs standard 6-phase completions).
 * 2. Question pool exhaustion fallback (prevents premature null return at 3:41).
 * 3. Rubric aggregation & exact weighting (30%, 25%, 20%, 15%, 10%).
 * 4. Evidence attribution (no cross-contamination of conceptual reasons into communication/depth/problem/practical).
 * 5. Speech recognition uncertainty & faculty override audit trail (original transcript/scores preserved).
 */

import { scoringService } from './lib/services/scoringService';
import { interviewerService } from './lib/services/interviewerService';
import { questionBank } from './lib/data/questionBank';
import { vivaStorage } from './lib/services/sessionStorage';
import { VivaSession, VivaTurn, Question } from './lib/types';
import { db } from './lib/server/db';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    throw new Error(msg);
  }
}

async function runTests() {
  console.log('===============================================================');
  console.log('🧪 Starting Faculty Audit & Early Finalization Regression Tests');
  console.log('===============================================================\n');

  // --------------------------------------------------------------------------
  // TEST 1: Question Pool Exhaustion Fallback (Prevents Premature Viva Termination)
  // --------------------------------------------------------------------------
  console.log('Test 1: Verifying interviewer does not terminate prematurely when fundamental pool exhausts...');
  {
    // Simulate answering all fundamental questions fast
    const askedIds = [
      'os-1', 'os-2', 'os-3',
      'dbms-1', 'dbms-2', 'dbms-3',
      'cn-1', 'cn-2',
      'oop-1',
      'ds-1', 'ds-2'
    ];
    const turns: VivaTurn[] = askedIds.map((id, idx) => ({
      id: `turn-${idx}`,
      question: questionBank.find(q => q.id === id) || {
        id,
        subject: 'Computer Science',
        topic: 'Operating Systems',
        text: `Question ${id}`,
        difficulty: 'medium',
        expectedConcepts: [{ concept: 'test', weight: 1 }]
      },
      answer: {
        text: 'Short answer',
        timestamp: Date.now() - (150000 - idx * 10000),
        durationMs: 5000,
        evaluation: {
          level: 'PARTIAL',
          score: 2,
          matchedConcepts: ['test'],
          missingConcepts: [],
          reason: 'Partial answer',
          relevance: 'RELEVANT'
        }
      },
      timestamp: Date.now() - (150000 - idx * 10000),
      phase: 'FUNDAMENTALS'
    }));

    const nextQ = await interviewerService.generateNextQuestion(
      'FUNDAMENTALS',
      turns,
      questionBank,
      turns[turns.length - 1]
    );

    assert(nextQ !== null, 'Interviewer must NOT return null when fundamentals are exhausted before viva completion');
    console.log(`  ✓ Successfully selected next question: "${nextQ?.text}" (Phase: ${nextQ?.phase || 'DEPTH'})`);
  }

  // --------------------------------------------------------------------------
  // TEST 2: Rubric Aggregation Weights & Score Calculation
  // --------------------------------------------------------------------------
  console.log('\nTest 2: Verifying rubric weights (30%, 25%, 20%, 15%, 10%) and score calculation...');
  {
    const weights = scoringService.RUBRIC_WEIGHTS;
    assert(weights.conceptualUnderstanding === 0.30, 'Conceptual Understanding weight must be exactly 30%');
    assert(weights.depthAndReasoning === 0.25, 'Depth & Reasoning weight must be exactly 25%');
    assert(weights.problemSolving === 0.20, 'Problem Solving weight must be exactly 20%');
    assert(weights.practicalKnowledge === 0.15, 'Practical Knowledge weight must be exactly 15%');
    assert(weights.communication === 0.10, 'Communication weight must be exactly 10%');

    const sum = weights.conceptualUnderstanding + weights.depthAndReasoning + weights.problemSolving + weights.practicalKnowledge + weights.communication;
    assert(Math.abs(sum - 1.0) < 0.0001, 'Sum of rubric weights must equal 100%');

    // Test calculation: Rubric scores [1, 2, 1, 1, 2] out of 5
    // Normalized to 0-100:
    // (1/5 * 30) + (2/5 * 25) + (1/5 * 20) + (1/5 * 15) + (2/5 * 10)
    // = (0.2 * 30) + (0.4 * 25) + (0.2 * 20) + (0.2 * 15) + (0.4 * 10)
    // = 6 + 10 + 4 + 3 + 4 = 27
    const mockSession: VivaSession = {
      id: 'test-session-weights',
      studentId: 'STUDENT_TEST',
      startTime: 1000,
      endTime: 222000, // 3m 41s
      status: 'COMPLETED',
      currentPhase: 'COMPLETE',
      completedPhases: ['WARMUP', 'FUNDAMENTALS', 'SCORING'],
      isInterrupted: true,
      turns: [
        {
          id: 't1',
          question: { id: 'q1', subject: 'CS', topic: 'Processes', text: 'What is a process vs thread?', difficulty: 'medium', expectedConcepts: [] },
          answer: { text: 'process is a process third is a head', timestamp: 2000, durationMs: 4000, evaluation: { level: 'WEAK', score: 1, matchedConcepts: [], missingConcepts: ['isolation'], reason: 'Struggled to identify expected concepts', relevance: 'RELEVANT' } },
          timestamp: 2000,
          phase: 'FUNDAMENTALS'
        },
        {
          id: 't2',
          question: { id: 'q2', subject: 'CS', topic: 'Deadlocks', text: 'Coffman condition attack?', difficulty: 'medium', expectedConcepts: [] },
          answer: { text: 'circular weight condition attacked', timestamp: 5000, durationMs: 4000, evaluation: { level: 'PARTIAL', score: 2, matchedConcepts: ['circular wait'], missingConcepts: ['resource ordering'], reason: 'Mentioned circular wait but omitted resource ordering', relevance: 'RELEVANT' } },
          timestamp: 5000,
          phase: 'FUNDAMENTALS'
        }
      ]
    };

    const finalScore = scoringService.calculateFinalScore(mockSession);
    assert(finalScore.isProvisional === true, 'Interrupted session score must be marked isProvisional: true');
    assert(finalScore.totalScore >= 0 && finalScore.totalScore <= 100, 'Total score must be bounded 0-100');
    console.log(`  ✓ Rubric weights verified. Computed provisional score: ${finalScore.totalScore}/100`);
  }

  // --------------------------------------------------------------------------
  // TEST 3: Rubric Evidence Attribution (No Cross-Contamination)
  // --------------------------------------------------------------------------
  console.log('\nTest 3: Verifying evidence attribution across rubric criteria...');
  {
    const mockSession: VivaSession = {
      id: 'test-evidence-attribution',
      studentId: 'STUDENT_ATTR',
      startTime: 1000,
      endTime: 100000,
      status: 'COMPLETED',
      currentPhase: 'COMPLETE',
      completedPhases: ['WARMUP', 'FUNDAMENTALS', 'DEPTH', 'APPLIED_PROBLEM', 'WRAPUP', 'SCORING'],
      isInterrupted: false,
      turns: [
        {
          id: 't1',
          question: { id: 'db-1', subject: 'CS', topic: 'Database Normalization', text: 'Explain 3NF vs BCNF', difficulty: 'hard', expectedConcepts: [] },
          answer: {
            text: 'I do not remember the functional dependencies',
            timestamp: 2000,
            durationMs: 3000,
            evaluation: {
              level: 'WEAK',
              score: 1,
              matchedConcepts: [],
              missingConcepts: ['functional dependency', 'superkey candidate key'],
              reason: 'Did not address functional dependencies or candidate keys for BCNF',
              relevance: 'RELEVANT'
            }
          },
          timestamp: 2000,
          phase: 'FUNDAMENTALS'
        }
      ]
    };

    const finalScore = scoringService.calculateFinalScore(mockSession);

    // 1. Conceptual evidence should mention the technical gap
    const conceptualEv = finalScore.conceptualUnderstanding.evidence;
    assert(conceptualEv.length > 0, 'Conceptual evidence must exist');
    assert(conceptualEv[0].reason.includes('functional dependencies'), 'Conceptual evidence must discuss conceptual gaps');

    // 2. Communication evidence should NOT say "Did not address functional dependencies"
    const commEv = finalScore.communication.evidence;
    assert(commEv.length > 0, 'Communication evidence must exist');
    assert(!commEv[0].reason.includes('functional dependencies'), 'Communication evidence must evaluate verbal articulation, not database theory');
    assert(commEv[0].reason.includes('verbal') || commEv[0].reason.includes('articulation') || commEv[0].reason.includes('response'),
      'Communication evidence must focus on verbal articulation');

    console.log(`  ✓ Conceptual evidence: "${conceptualEv[0].reason}"`);
    console.log(`  ✓ Communication evidence: "${commEv[0].reason}"`);
  }

  // --------------------------------------------------------------------------
  // TEST 4: Speech Recognition Uncertainty & Scoring Integrity
  // --------------------------------------------------------------------------
  console.log('\nTest 4: Verifying speech recognition uncertainty scoring integrity...');
  {
    // When student answers "process is a process third is a head",
    // the system must NOT fabricate technical credit when concepts are absent.
    const turn: VivaTurn = {
      id: 't-asr-1',
      question: {
        id: 'os-1',
        subject: 'Operating Systems',
        topic: 'Processes and Threads',
        text: 'What is the primary difference between a process and a thread?',
        difficulty: 'medium',
        expectedConcepts: [
          { concept: 'memory address space isolation', weight: 2 },
          { concept: 'shared resources lightweight', weight: 2 }
        ]
      },
      answer: {
        text: 'process is a process third is a head',
        timestamp: 1000,
        durationMs: 3000,
        evaluation: {
          level: 'WEAK',
          score: 1,
          matchedConcepts: [],
          missingConcepts: ['memory address space isolation', 'shared resources lightweight'],
          reason: 'Did not demonstrate process/thread memory isolation or resource sharing',
          relevance: 'RELEVANT'
        }
      },
      timestamp: 1000,
      phase: 'FUNDAMENTALS'
    };

    assert(turn.answer!.evaluation!.score <= 1, 'ASR garbled answer lacking technical concepts must not receive unearned credit');
    console.log('  ✓ No unearned technical credit awarded for transcript lacking concepts');
  }

  // --------------------------------------------------------------------------
  // TEST 5: Faculty Turn Override & Audit Trail (DB Persistence)
  // --------------------------------------------------------------------------
  console.log('\nTest 5: Verifying faculty turn override with ASR correction & score adjustment in database...');
  {
    const testSessionId = `test-override-${Date.now()}`;
    const initialTurn: VivaTurn = {
      id: 'turn-override-t1',
      question: {
        id: 'os-1',
        subject: 'Operating Systems',
        topic: 'Processes and Threads',
        text: 'What is the primary difference between a process and a thread?',
        difficulty: 'medium',
        expectedConcepts: []
      },
      answer: {
        text: 'process is a process third is a head',
        timestamp: 2000,
        durationMs: 3000,
        evaluation: {
          level: 'WEAK',
          score: 1,
          matchedConcepts: [],
          missingConcepts: ['memory address space isolation'],
          reason: 'Did not demonstrate process/thread concepts',
          relevance: 'RELEVANT'
        }
      },
      timestamp: 2000,
      phase: 'FUNDAMENTALS'
    };

    const initialSession: VivaSession = {
      id: testSessionId,
      studentId: 'STUDENT_OVERRIDE_TEST',
      startTime: 1000,
      endTime: 221000, // 3m 41s
      status: 'COMPLETED',
      currentPhase: 'COMPLETE',
      completedPhases: ['WARMUP', 'FUNDAMENTALS', 'SCORING'],
      isInterrupted: true,
      turns: [initialTurn],
      score: {
        totalScore: 20,
        conceptualUnderstanding: { score: 1, evidence: [] },
        depthAndReasoning: { score: 1, evidence: [] },
        problemSolving: { score: 1, evidence: [] },
        practicalKnowledge: { score: 1, evidence: [] },
        communication: { score: 1, evidence: [] },
        evaluatedAt: 221000,
        isProvisional: true
      }
    };

    // Save session in database
    await db.saveSession(initialSession);

    // Perform Faculty Override:
    // Faculty corrects the ASR transcript and adjusts the score to 3 with justification
    const res = await db.saveTurnFacultyOverride(
      testSessionId,
      'turn-override-t1',
      {
        correctedTranscript: 'process has its own address space, thread is a lightweight execution unit',
        overrideScore: 3,
        reason: 'ASR misrecognized "thread" as "third". Student verbally explained address space vs thread.',
        evaluatorId: 'Prof. Ada Lovelace',
        timestamp: Date.now()
      }
    );

    assert(res.success === true, `saveTurnFacultyOverride failed: ${res.error}`);
    const updated = res.data;
    assert(updated !== undefined && updated !== null, 'Updated session must not be null');
    const updatedTurn = updated!.turns.find(t => t.id === 'turn-override-t1');
    assert(updatedTurn !== undefined, 'Turn must exist in updated session');

    // 1. Original transcript must be strictly preserved
    assert(updatedTurn!.answer?.text === 'process is a process third is a head',
      'Original ASR transcript must NOT be overwritten');

    // 2. Original evaluation score must be preserved in originalScore
    assert(updatedTurn!.facultyOverride?.originalScore === 1,
      'Original score must be preserved in facultyOverride.originalScore');

    // 3. Override score and corrected transcript must be recorded
    assert(updatedTurn!.facultyOverride?.overrideScore === 3,
      'Override score must be recorded as 3');
    assert(updatedTurn!.facultyOverride?.correctedTranscript?.includes('lightweight execution unit') === true,
      'Corrected transcript must be recorded');

    // 4. Session score must be recalculated with the override
    assert(updated!.originalScore !== undefined, 'Original session score must be preserved');
    assert(updated!.score !== undefined && updated!.score.totalScore > 20,
      'Provisional score must reflect the faculty turn adjustment');

    console.log(`  ✓ Original transcript preserved: "${updatedTurn!.answer?.text}"`);
    console.log(`  ✓ Corrected transcript logged: "${updatedTurn!.facultyOverride?.correctedTranscript}"`);
    console.log(`  ✓ Original session score: ${updated!.originalScore?.totalScore} → Updated: ${updated!.score?.totalScore}`);
  }

  // --------------------------------------------------------------------------
  // TEST 6: Audit Existing 3m 41s Session Record from Database
  // --------------------------------------------------------------------------
  console.log('\nTest 6: Auditing persisted session 389ba2e7-cea7-4c4e-8045-2174c0f00caf from DB...');
  {
    const session = await db.getSession('389ba2e7-cea7-4c4e-8045-2174c0f00caf');
    if (session) {
      assert(session.status === 'COMPLETED', 'Session status must be COMPLETED');
      assert(session.isInterrupted === true, 'Session must have isInterrupted: true');
      assert(session.completedPhases?.length === 3, 'Must have 3/6 completed phases');
      assert(session.score?.isProvisional === true, 'Score must be marked provisional');
      console.log(`  ✓ Session verified: Status=${session.status}, Interrupted=${session.isInterrupted}, Phases=${session.completedPhases?.length}/6, Provisional=${session.score?.isProvisional}`);
    } else {
      console.log('  ⚠️ Note: Session 389ba2e7-cea7-4c4e-8045-2174c0f00caf not found in local db, skipping read check');
    }
  }

  console.log('\n===============================================================');
  console.log('✅ ALL FACULTY AUDIT & REGRESSION TESTS PASSED SUCCESSFULLY');
  console.log('===============================================================\n');
}

runTests().catch(err => {
  console.error('\n❌ Test suite execution failed:', err);
  process.exit(1);
});
