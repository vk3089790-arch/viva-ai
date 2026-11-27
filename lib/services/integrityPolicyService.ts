import {
  IntegrityCategory,
  IntegrityEvent,
  VivaSession,
  EnforcementStage,
  SessionFacultyDecision,
  FinalVivaScore,
} from '../types';

export interface IntegrityPolicyConfig {
  firstWarningThreshold: number; // default: 1
  finalWarningThreshold: number; // default: 2
  mandatoryReviewThreshold: number; // default: 2
  recoveryWindowSeconds: number; // default: 20
  combinedCategories: IntegrityCategory[];
  deduplicationWindowMs: number;
}

export const DEFAULT_INTEGRITY_POLICY_CONFIG: IntegrityPolicyConfig = {
  firstWarningThreshold: 1,
  finalWarningThreshold: 2,
  mandatoryReviewThreshold: 2,
  recoveryWindowSeconds: 20,
  combinedCategories: [
    'TAB_HIDDEN',
    'WINDOW_BLUR',
    'MULTIPLE_SPEAKERS',
    'POSSIBLE_EXTERNAL_ASSISTANCE',
    'MANUAL_FACULTY_FLAG',
    'FACE_NOT_DETECTED',
    'MULTIPLE_FACES_DETECTED',
  ],
  deduplicationWindowMs: 2000,
};

export interface PolicyEvaluationResult {
  incidentCount: number;
  combinedIncidents: IntegrityEvent[];
  allIncidents: IntegrityEvent[];
  categoriesInvolved: IntegrityCategory[];
  countsByCategory: Record<IntegrityCategory, number>;
  stage: EnforcementStage;
  mandatoryReview: boolean;
  isEscalated: boolean;
  warningTitle?: string;
  warningMessage?: string;
  correctiveAction?: string;
  escalationReason?: string;
}

export class IntegrityPolicyService {
  private config: IntegrityPolicyConfig;

  constructor(customConfig?: Partial<IntegrityPolicyConfig>) {
    this.config = {
      ...DEFAULT_INTEGRITY_POLICY_CONFIG,
      ...customConfig,
    };
  }

  public getConfig(): IntegrityPolicyConfig {
    return { ...this.config };
  }

  public setConfig(updated: Partial<IntegrityPolicyConfig>): void {
    this.config = { ...this.config, ...updated };
  }

  /**
   * Determine whether an integrity event represents a valid incident
   * and not an unsupported frame, initialization state, or camera failure.
   */
  public isValidIncident(event: IntegrityEvent): boolean {
    if (!event || !event.category) return false;

    // Filter out unsupported frame indicators or initialization artifacts
    if (event.evidence && (
      event.evidence.includes('UNSUPPORTED') ||
      event.evidence.includes('Initialization error') ||
      event.evidence.includes('camera hardware failure')
    )) {
      return false;
    }

    if (event.description && event.description.includes('UNSUPPORTED')) {
      return false;
    }

    return true;
  }

  /**
   * Deduplicate events to count distinct validated incidents
   * rather than raw browser events or repeated frames.
   */
  public deduplicateIncidents(
    events: IntegrityEvent[],
    windowMs: number = this.config.deduplicationWindowMs
  ): IntegrityEvent[] {
    if (!Array.isArray(events) || events.length === 0) return [];

    const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
    const deduplicated: IntegrityEvent[] = [];
    const seenIds = new Set<string>();

    for (const evt of sorted) {
      if (seenIds.has(evt.id)) continue;
      seenIds.add(evt.id);

      if (!this.isValidIncident(evt)) continue;

      const last = deduplicated[deduplicated.length - 1];
      if (last) {
        // Same category within deduplication window
        if (
          last.category === evt.category &&
          Math.abs(evt.timestamp - last.timestamp) < windowMs
        ) {
          continue;
        }

        // Overlapping visibility / blur
        if (
          (last.category === 'TAB_HIDDEN' && evt.category === 'WINDOW_BLUR') ||
          (last.category === 'WINDOW_BLUR' && evt.category === 'TAB_HIDDEN')
        ) {
          if (Math.abs(evt.timestamp - last.timestamp) < windowMs) {
            // Keep TAB_HIDDEN as canonical, skip duplicate blur
            if (last.category === 'TAB_HIDDEN') {
              continue;
            }
          }
        }
      }

      deduplicated.push(evt);
    }

    return deduplicated;
  }

  /**
   * Get specific student-facing corrective action for an integrity event category.
   */
  public getCorrectiveAction(category: IntegrityCategory): string {
    switch (category) {
      case 'TAB_HIDDEN':
        return 'Please keep this viva window active and visible on your screen. Do not switch tabs or minimize the browser.';
      case 'FACE_NOT_DETECTED':
        return 'Please position your face clearly in the camera view with adequate lighting.';
      case 'MULTIPLE_FACES_DETECTED':
        return 'Please ensure you are alone and no other persons appear in the camera view.';
      case 'WINDOW_BLUR':
        return 'Please keep the viva browser window in focus and avoid clicking outside the application.';
      case 'MULTIPLE_SPEAKERS':
        return 'Please ensure you are speaking alone in a quiet, isolated environment.';
      case 'POSSIBLE_EXTERNAL_ASSISTANCE':
        return 'Please answer directly from your own understanding without consulting external aids.';
      default:
        return 'Please maintain continuous focus on your viva interview window.';
    }
  }

  /**
   * Evaluate session integrity policy and return authoritative enforcement state.
   */
  public evaluatePolicy(
    session: Pick<VivaSession, 'integrityEvents' | 'status' | 'mandatoryReview' | 'enforcementStage'> & {
      facultyDecision?: SessionFacultyDecision;
    },
    customConfig?: Partial<IntegrityPolicyConfig>
  ): PolicyEvaluationResult {
    const cfg = { ...this.config, ...customConfig };
    const rawEvents = session.integrityEvents || [];
    const allIncidents = this.deduplicateIncidents(rawEvents, cfg.deduplicationWindowMs);

    // Filter to combined policy categories
    const combinedSet = new Set<IntegrityCategory>(cfg.combinedCategories);
    const combinedIncidents = allIncidents.filter(e => combinedSet.has(e.category));
    const incidentCount = combinedIncidents.length;

    // Categories involved
    const categoriesInvolved = Array.from(new Set(combinedIncidents.map(e => e.category)));

    // Counts by category
    const countsByCategory: Record<IntegrityCategory, number> = {
      TAB_HIDDEN: 0,
      WINDOW_BLUR: 0,
      MULTIPLE_SPEAKERS: 0,
      POSSIBLE_EXTERNAL_ASSISTANCE: 0,
      MANUAL_FACULTY_FLAG: 0,
      FACE_NOT_DETECTED: 0,
      MULTIPLE_FACES_DETECTED: 0,
    };

    allIncidents.forEach(e => {
      if (countsByCategory[e.category] !== undefined) {
        countsByCategory[e.category]++;
      }
    });

    const decisionType = session.facultyDecision?.type || session.facultyDecision?.decision;
    const isDismissedOrCleared = Boolean(
      decisionType === 'DISMISSED_FALSE_POSITIVE' || decisionType === 'NO_PENALTY'
    );

    // Check if session was terminated
    if (session.status === 'TERMINATED' || session.enforcementStage === 'TERMINATED') {
      return {
        incidentCount,
        combinedIncidents,
        allIncidents,
        categoriesInvolved,
        countsByCategory,
        stage: 'TERMINATED',
        mandatoryReview: !isDismissedOrCleared,
        isEscalated: !isDismissedOrCleared,
        warningTitle: isDismissedOrCleared ? 'Session Terminated (Appeal Granted)' : 'Session Terminated',
        warningMessage: isDismissedOrCleared
          ? 'This terminated session was reviewed and cleared by faculty.'
          : 'This viva session has been terminated under the configured enforcement policy.',
        correctiveAction: isDismissedOrCleared
          ? 'Faculty determination recorded.'
          : 'Please contact faculty or submit a technical restart appeal.',
        escalationReason: 'Session terminated due to device unavailability past the 20-second deadline.',
      };
    }

    const mandatoryReview = isDismissedOrCleared
      ? false
      : (incidentCount >= cfg.mandatoryReviewThreshold || Boolean(session.mandatoryReview));

    // Determine Graduated Enforcement Stage
    if (incidentCount === 0) {
      return {
        incidentCount: 0,
        combinedIncidents: [],
        allIncidents,
        categoriesInvolved: [],
        countsByCategory,
        stage: 'NORMAL',
        mandatoryReview: false,
        isEscalated: false,
      };
    }

    if (incidentCount === cfg.firstWarningThreshold) {
      const latest = combinedIncidents[combinedIncidents.length - 1];
      const correctiveAction = this.getCorrectiveAction(latest.category);
      return {
        incidentCount,
        combinedIncidents,
        allIncidents,
        categoriesInvolved,
        countsByCategory,
        stage: 'FIRST_WARNING',
        mandatoryReview,
        isEscalated: false,
        warningTitle: 'Academic Integrity Notice (Warning 1)',
        warningMessage: `Integrity signal recorded: ${latest.category}. This is your first warning.`,
        correctiveAction,
        escalationReason: undefined,
      };
    }

    if (incidentCount === cfg.finalWarningThreshold) {
      const categoriesText = categoriesInvolved.join(', ');
      return {
        incidentCount,
        combinedIncidents,
        allIncidents,
        categoriesInvolved,
        countsByCategory,
        stage: 'FINAL_WARNING',
        mandatoryReview,
        isEscalated: !isDismissedOrCleared,
        warningTitle: 'Final Integrity Warning (Session Flagged)',
        warningMessage: `Second integrity incident detected across monitored categories (${categoriesText}). This session is now flagged for mandatory faculty review.`,
        correctiveAction: 'Please strictly maintain camera view and stay within the viva window for the remainder of your assessment.',
        escalationReason: `Accumulated ${incidentCount} incidents across combined categories (${categoriesText}).`,
      };
    }

    // Third and subsequent incidents
    const categoriesText = categoriesInvolved.join(', ');
    return {
      incidentCount,
      combinedIncidents,
      allIncidents,
      categoriesInvolved,
      countsByCategory,
      stage: 'FLAGGED_FOR_REVIEW',
      mandatoryReview,
      isEscalated: !isDismissedOrCleared,
      warningTitle: 'Session Flagged for Mandatory Faculty Review',
      warningMessage: `Total of ${incidentCount} integrity incidents recorded across: ${categoriesText}. This session requires mandatory faculty review prior to final grade authorization.`,
      correctiveAction: 'Please complete remaining viva questions. Your answers and rubric evaluations are preserved for faculty review.',
      escalationReason: `Repeated policy incidents (${incidentCount} total) across categories: ${categoriesText}.`,
    };
  }

  /**
   * Apply an authorized faculty review decision and institutional policy penalty.
   * Keeps original assessment untouched in originalScore, records justification and evaluator.
   */
  public applyFacultyDecision(
    session: VivaSession,
    decision: SessionFacultyDecision
  ): VivaSession {
    const decType = decision.type || decision.decision || 'NO_PENALTY';
    const normalizedDecision: SessionFacultyDecision = {
      ...decision,
      type: (decision.type || decision.decision || 'NO_PENALTY') as SessionFacultyDecision['type'],
      decision: (decision.decision || decision.type || 'NO_PENALTY') as SessionFacultyDecision['decision'],
    };

    const updated: VivaSession = {
      ...session,
      facultyDecision: normalizedDecision,
      mandatoryReview: decType === 'CONFIRMED_VIOLATION' ? true : false,
    };

    // Store originalScore if not already stored
    if (!updated.originalScore && updated.score) {
      updated.originalScore = JSON.parse(JSON.stringify(updated.score));
    }

    // If an explicit institutional penalty percentage is authorized by faculty:
    if (
      decType === 'CONFIRMED_VIOLATION' &&
      typeof decision.penaltyPercentage === 'number' &&
      decision.penaltyPercentage > 0 &&
      updated.score
    ) {
      const factor = Math.max(0, 1 - decision.penaltyPercentage / 100);
      const originalTotal = updated.originalScore?.totalScore ?? updated.score.totalScore;
      const adjustedTotal = Math.round(originalTotal * factor);

      const adjustedScore: FinalVivaScore = {
        ...updated.score,
        totalScore: adjustedTotal,
      };

      updated.score = adjustedScore;
      normalizedDecision.adjustedScore = adjustedScore;
    } else if (
      decType === 'DISMISSED_FALSE_POSITIVE' ||
      decType === 'NO_PENALTY'
    ) {
      // Restore original score if previously penalized
      if (updated.originalScore) {
        updated.score = JSON.parse(JSON.stringify(updated.originalScore));
      }
    }

    return updated;
  }
}

export const integrityPolicyService = new IntegrityPolicyService();
