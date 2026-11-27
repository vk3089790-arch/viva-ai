import { FinalVivaScore, ScoreEvidence, VivaSession, RubricScore, VivaTurn } from '../types';

export const RUBRIC_WEIGHTS = {
  conceptualUnderstanding: 0.30,
  depthAndReasoning: 0.25,
  problemSolving: 0.20,
  practicalKnowledge: 0.15,
  communication: 0.10,
} as const;

export class ScoringService {
  readonly RUBRIC_WEIGHTS = RUBRIC_WEIGHTS;

  calculateFinalScore(session: VivaSession): FinalVivaScore | undefined {
    if (!session.turns || session.turns.length === 0) {
      return undefined;
    }

    const assessedTurns = session.turns.filter((turn) => turn.answer?.evaluation);
    if (assessedTurns.length === 0) {
      return undefined;
    }

    const getTurnScore = (turn: VivaTurn): number => {
      if (typeof turn.facultyOverride?.overrideScore === 'number') {
        return Math.max(0, Math.min(5, turn.facultyOverride.overrideScore));
      }
      if (!turn.answer?.evaluation) return 0;
      const ev = turn.answer.evaluation;
      if (ev.disposition === 'SKIPPED' || ev.relevance === 'OFF_TOPIC') return 0;
      if (ev.level === 'STRONG') return 5;
      if (ev.level === 'PARTIAL') return 3;
      return 1;
    };

    const generateEvidence = (
      turns: VivaTurn[],
      criterionType: 'CONCEPTUAL' | 'DEPTH' | 'PROBLEM' | 'PRACTICAL' | 'COMMUNICATION' = 'CONCEPTUAL'
    ): ScoreEvidence[] => {
      return turns.map((t) => {
        const ev = t.answer?.evaluation;
        const turnIdx = session.turns.indexOf(t);
        const answerText = t.facultyOverride?.correctedTranscript ?? t.answer?.text ?? '';

        let reason = '';
        if (t.facultyOverride) {
          const overrideScoreStr = t.facultyOverride.overrideScore !== undefined ? `${t.facultyOverride.overrideScore}/5` : 'Score Adjusted';
          reason = `[Faculty Override (${overrideScoreStr}): ${t.facultyOverride.reason}]`;
          if (t.facultyOverride.correctedTranscript && t.facultyOverride.correctedTranscript !== t.answer?.text) {
            reason += ` (Corrected: "${t.facultyOverride.correctedTranscript}")`;
          }
        } else if (criterionType === 'COMMUNICATION') {
          const textLen = answerText.trim().length;
          if (ev?.disposition === 'SKIPPED') {
            reason = 'Question was skipped; no verbal response provided.';
          } else if (ev?.relevance === 'OFF_TOPIC') {
            reason = 'Response was off-topic and did not address the question verbally.';
          } else if (ev?.level === 'STRONG') {
            reason = textLen >= 30
              ? 'Clear, well-structured, and comprehensive verbal response.'
              : 'Direct, articulate, and accurate verbal communication.';
          } else if (ev?.level === 'PARTIAL') {
            reason = 'Partially articulated explanation; communicated intent with moderate verbal clarity.';
          } else {
            reason = textLen < 20
              ? `Brief or minimal verbal response ("${answerText.slice(0, 35)}..."); lacked structural elaboration.`
              : 'Spoken explanation lacked structural clarity and comprehensive articulation.';
          }
        } else if (criterionType === 'DEPTH') {
          reason = ev?.reason ? `Depth analysis: ${ev.reason}` : `Evaluated depth of reasoning and trade-offs on ${t.question.topic}.`;
        } else if (criterionType === 'PROBLEM') {
          reason = ev?.reason ? `Problem solving: ${ev.reason}` : `Evaluated scenario analysis and problem decomposition on ${t.question.topic}.`;
        } else if (criterionType === 'PRACTICAL') {
          reason = ev?.reason ? `Practical knowledge: ${ev.reason}` : `Evaluated practical system knowledge and implementation mechanisms on ${t.question.topic}.`;
        } else {
          // CONCEPTUAL
          reason = ev?.reason || '';
          if (!reason) {
            if (ev?.disposition === 'SKIPPED') {
              reason = 'Question was skipped by the student (0 credit awarded).';
            } else if (ev?.relevance === 'OFF_TOPIC') {
              reason = 'Response was off-topic and did not address the expected concepts (0 credit awarded).';
            } else if (ev?.level === 'STRONG') {
              reason = `Demonstrated strong concept mastery for ${t.question.topic}.`;
            } else if (ev?.level === 'PARTIAL') {
              reason = `Mentioned some key concepts for ${t.question.topic} but lacked depth.`;
            } else {
              reason = `Struggled to identify the expected concepts for ${t.question.topic}.`;
            }
          }
        }

        // Audit check for contaminated / duplicated prior turn answer
        if (turnIdx > 0 && !t.facultyOverride) {
          const prevTurn = session.turns[turnIdx - 1];
          const prevText = prevTurn.answer?.text?.trim();
          if (prevText && prevText.length > 20) {
            if (answerText.trim() === prevText) {
              reason = `[Audit Note: Identical prior answer submitted] ${reason}`;
            } else if (answerText.startsWith(prevText)) {
              reason = `[Audit Note: Contains prepended prior answer text] ${reason}`;
            }
          }
        }

        return {
          question: t.question.text,
          answer: answerText,
          timestamp: t.timestamp,
          turnNumber: turnIdx + 1,
          reason,
        };
      });
    };

    const createRubric = (
      turns: VivaTurn[],
      unassessedReason: string,
      criterionType: 'CONCEPTUAL' | 'DEPTH' | 'PROBLEM' | 'PRACTICAL' = 'CONCEPTUAL'
    ): { rubric: RubricScore; rawScore: number } => {
      if (turns.length === 0) {
        return {
          rubric: {
            score: 0,
            isAssessed: false,
            evidence: [
              {
                question: 'Rubric Criterion',
                answer: 'N/A',
                timestamp: session.startTime || Date.now(),
                turnNumber: 0,
                reason: unassessedReason,
              },
            ],
          },
          rawScore: 0,
        };
      }

      const totalVal = turns.reduce((acc, t) => acc + getTurnScore(t), 0);
      const rawAvg = totalVal / turns.length;
      const score = Math.max(0, Math.min(5, Math.round(rawAvg)));

      return {
        rubric: {
          score,
          isAssessed: true,
          evidence: generateEvidence(turns.slice(0, 3), criterionType),
        },
        rawScore: rawAvg,
      };
    };

    // Technical turn filter: Warmup project introductions and Wrapup closing remarks must NOT receive technical rubric marks
    const isTechnicalTurn = (t: VivaTurn): boolean => {
      const qId = t.question.id.toLowerCase();
      if (qId.startsWith('warmup') || qId.startsWith('wrapup')) return false;
      const topicLower = (t.question.topic || '').toLowerCase();
      if (
        topicLower.includes('warmup') ||
        topicLower.includes('wrapup') ||
        topicLower.includes('introduction') ||
        topicLower.includes('closing')
      ) {
        return false;
      }
      return true;
    };

    const technicalTurns = assessedTurns.filter(isTechnicalTurn);

    // 1. Conceptual Understanding (30% weight)
    const conceptTurns = technicalTurns.filter(
      (t) => !t.question.isFollowUp || t.answer?.evaluation?.level === 'STRONG'
    );
    const { rubric: conceptualUnderstanding, rawScore: rawConceptual } = createRubric(
      conceptTurns.length > 0 ? conceptTurns : technicalTurns,
      'Criteria not assessed: no technical conceptual questions completed.',
      'CONCEPTUAL'
    );

    // 2. Depth and Reasoning (25% weight)
    const depthTurns = technicalTurns.filter(
      (t) =>
        t.phase === 'DEPTH' ||
        t.question.phase === 'DEPTH' ||
        t.question.isFollowUp ||
        (t.question.followUpDepth !== undefined && t.question.followUpDepth > 0) ||
        t.question.difficulty === 'hard'
    );
    const { rubric: depthAndReasoning, rawScore: rawDepth } = createRubric(
      depthTurns,
      'Criteria not assessed: session ended before depth or follow-up questions were completed.',
      'DEPTH'
    );

    // 3. Problem Solving (20% weight)
    const problemTurns = technicalTurns.filter(
      (t) =>
        t.phase === 'APPLIED_PROBLEM' ||
        t.question.phase === 'APPLIED_PROBLEM' ||
        t.question.id.startsWith('applied-') ||
        t.question.difficulty === 'medium' ||
        t.question.difficulty === 'hard'
    );
    const { rubric: problemSolving, rawScore: rawProblem } = createRubric(
      problemTurns,
      'Criteria not assessed: no problem-solving or analytical questions were completed.',
      'PROBLEM'
    );

    // 4. Practical Knowledge (15% weight)
    const practicalTurns = technicalTurns.filter(
      (t) =>
        ['Database Systems', 'Operating Systems', 'Computer Networks', 'Data Structures'].includes(
          t.question.topic
        ) &&
        (t.phase === 'APPLIED_PROBLEM' ||
          t.question.id.startsWith('applied-') ||
          t.question.difficulty === 'medium' ||
          t.question.difficulty === 'hard' ||
          /virtual|paging|deadlock|normal|2nf|3nf|chain|collis|routing|socket|packet|thread dump|overselling|autocomplete/i.test(
            t.question.text
          ))
    );
    const { rubric: practicalKnowledge, rawScore: rawPractical } = createRubric(
      practicalTurns,
      'Criteria not assessed: no practical application questions were completed.',
      'PRACTICAL'
    );

    // 5. Communication (10% weight)
    let commScore = 0;
    let rawComms = 0;
    const answeredNonSkipped = assessedTurns.filter(
      (t) =>
        t.answer?.evaluation?.disposition !== 'SKIPPED' &&
        t.answer?.evaluation?.relevance !== 'OFF_TOPIC'
    );
    if (answeredNonSkipped.length > 0) {
      const commValues = answeredNonSkipped.map((t) => {
        const textLen = (t.answer?.text || '').trim().length;
        if (t.answer?.evaluation?.level === 'STRONG') return textLen >= 30 ? 5 : 4;
        if (t.answer?.evaluation?.level === 'PARTIAL') return 3;
        return 2;
      });
      rawComms = commValues.reduce((a, b) => a + b, 0) / commValues.length;
      commScore = Math.max(0, Math.min(5, Math.round(rawComms)));
    }
    const communication: RubricScore = {
      score: commScore,
      evidence: generateEvidence(
        answeredNonSkipped.length > 0 ? answeredNonSkipped.slice(0, 3) : assessedTurns.slice(0, 1),
        'COMMUNICATION'
      ),
    };

    // Calculate final score using existing documented weights:
    // Conceptual: 30%, Depth: 25%, Problem: 20%, Practical: 15%, Communication: 10%
    // Use raw unrounded category averages to calculate weighted sum, preventing compounded integer round-up inflation:
    const unroundedTotal =
      (rawConceptual / 5) * 30 +
      (rawDepth / 5) * 25 +
      (rawProblem / 5) * 20 +
      (rawPractical / 5) * 15 +
      (commScore / 5) * 10;

    const totalScore = Math.max(0, Math.min(100, Math.round(unroundedTotal)));

    // Track unassessed criteria count
    const unassessedCriteriaCount = [
      conceptTurns.length,
      depthTurns.length,
      problemTurns.length,
      practicalTurns.length,
      answeredNonSkipped.length,
    ].filter((cnt) => cnt === 0).length;

    const isProvisional =
      session.status === 'TERMINATED' ||
      session.mandatoryReview === true ||
      session.isInterrupted === true ||
      unassessedCriteriaCount > 0 ||
      assessedTurns.length < 5;

    const provisionalReason = session.status === 'TERMINATED'
      ? 'Session terminated early under device/integrity policy'
      : session.isInterrupted
      ? 'Session ended early before completing all viva phases'
      : session.mandatoryReview
      ? 'Flagged for mandatory faculty review'
      : unassessedCriteriaCount > 0
      ? `${unassessedCriteriaCount} rubric criteria unassessed`
      : assessedTurns.length < 5
      ? 'Fewer than standard viva questions completed'
      : undefined;

    return {
      conceptualUnderstanding,
      depthAndReasoning,
      problemSolving,
      practicalKnowledge,
      communication,
      totalScore,
      isProvisional,
      provisionalReason,
      unroundedTotal: Math.round(unroundedTotal * 100) / 100,
      unassessedCriteriaCount,
    };
  }
}

export const scoringService = new ScoringService();
