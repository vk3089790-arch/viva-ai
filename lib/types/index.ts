export type VivaPhase =
  | 'WARMUP'
  | 'FUNDAMENTALS'
  | 'DEPTH'
  | 'APPLIED_PROBLEM'
  | 'APPLIED'
  | 'WRAPUP'
  | 'SCORING'
  | 'COMPLETE';

export interface PhaseTransitionRecord {
  phase?: VivaPhase;
  fromPhase?: VivaPhase;
  toPhase?: VivaPhase;
  timestamp?: number;
  enteredAt?: number;
  elapsedMs: number;
  reason: string;
}

export type Evaluation = 'STRONG' | 'PARTIAL' | 'WEAK';

export type Relevance = 'RELEVANT' | 'ON_TOPIC' | 'OFF_TOPIC';

export type AnswerDisposition = 'ANSWERED' | 'SKIPPED' | 'OFF_TOPIC';

export interface ExpectedConcept {
  concept: string;
  aliases?: string[];
  weight?: number; // 0-100 or relative weight
}

export interface DetailedEvaluation {
  level: Evaluation;
  score: number;
  matchedConcepts: string[];
  missingConcepts: string[];
  reason: string;
  relevance: Relevance;
  disposition?: AnswerDisposition;
  topic?: string;
  questionId?: string;
  turnId?: string;
}

export interface AppliedProblemDetails {
  scenario: string;
  expectedApproach?: string;
}

export interface Question {
  id: string;
  subject: string;
  topic: string;
  text: string; // The question itself
  difficulty: 'easy' | 'medium' | 'hard';
  expectedConcepts: ExpectedConcept[];
  parentQuestionId?: string;
  isFollowUp?: boolean;
  followUpDepth?: number;
  feedback?: string;
  phase?: VivaPhase;
  scenarioContext?: string;
  appliedProblem?: AppliedProblemDetails;
  depthSelectionReason?: string;
}

export interface Answer {
  text: string;
  transcriptSegments?: string[];
  evaluation?: DetailedEvaluation;
}

export interface TurnFacultyOverride {
  originalTranscript?: string;
  correctedTranscript?: string;
  originalScore?: number;
  overrideScore?: number;
  reason: string;
  overrideReason?: string;
  evaluatorId: string;
  timestamp: number;
}

export interface VivaTurn {
  id: string;
  question: Question;
  answer?: Answer;
  timestamp: number;
  phase?: VivaPhase;
  elapsedMs?: number;
  isFollowUp?: boolean;
  depthSelectionReason?: string;
  facultyOverride?: TurnFacultyOverride;
}

export interface TranscriptSegment {
  id: string;
  speaker: 'AI' | 'STUDENT';
  text: string;
  timestamp: number;
  turnId?: string;
}

export interface ScoreEvidence {
  question: string;
  answer: string;
  timestamp: number;
  turnNumber: number;
  reason: string;
}

export interface RubricScore {
  score: number; // 0-5
  evidence: ScoreEvidence[];
  isAssessed?: boolean;
}

export interface FinalVivaScore {
  conceptualUnderstanding: RubricScore;
  depthAndReasoning: RubricScore;
  problemSolving: RubricScore;
  practicalKnowledge: RubricScore;
  communication: RubricScore;
  totalScore: number; // 0-100
  isProvisional?: boolean;
  provisionalReason?: string;
  unroundedTotal?: number;
  unassessedCriteriaCount?: number;
}

export type IntegritySeverity = 'LOW' | 'MEDIUM' | 'HIGH';

export type IntegrityCategory =
  | 'TAB_HIDDEN'
  | 'WINDOW_BLUR'
  | 'MULTIPLE_SPEAKERS'
  | 'POSSIBLE_EXTERNAL_ASSISTANCE'
  | 'MANUAL_FACULTY_FLAG'
  | 'FACE_NOT_DETECTED'
  | 'MULTIPLE_FACES_DETECTED';

export type FacultyDecisionType =
  | 'NO_CONCERN'
  | 'NEEDS_FURTHER_REVIEW'
  | 'CONFIRMED_VIOLATION'
  | 'DISMISSED_FALSE_POSITIVE'
  | 'RESTART_REQUESTED';

export interface FacultyReview {
  decision: FacultyDecisionType | string;
  reason?: string;
  timestamp: number;
  reviewerId?: string;
}

export interface IntegrityEvent {
  id: string;
  sessionId?: string;
  timestamp: number;
  category: IntegrityCategory;
  severity: IntegritySeverity;
  description: string;
  evidence?: string;
  durationMs?: number;
  reviewed: boolean;
  facultyDecision?: string;
  facultyReview?: FacultyReview;
}

export type SessionStatus = 'IN_PROGRESS' | 'COMPLETED' | 'TERMINATED';

export type EnforcementStage =
  | 'NORMAL'
  | 'FIRST_WARNING'
  | 'FINAL_WARNING'
  | 'FLAGGED_FOR_REVIEW'
  | 'TERMINATED';

export type DeviceType = 'camera' | 'microphone';

export type DeviceFailureReason =
  | 'TRACK_MUTED'
  | 'TRACK_DISABLED'
  | 'TRACK_ENDED'
  | 'PERMISSION_DENIED'
  | 'HARDWARE_DISCONNECTED'
  | 'INITIALIZATION_ERROR'
  | 'DEVICE_UNAVAILABLE'
  | 'RECOVERED';

export interface DeviceAvailabilityEvent {
  id: string;
  device: DeviceType;
  status?: 'UNAVAILABLE' | 'RESTORED' | 'TERMINATED' | 'AVAILABLE';
  state?: 'UNAVAILABLE' | 'RESTORED' | 'TERMINATED' | 'AVAILABLE';
  recoveryCountdownSeconds?: number;
  reason: DeviceFailureReason;
  timestamp: number;
  deadline?: number;
  durationMs?: number;
  details?: string;
}

export interface SessionFacultyDecision {
  decision?: 'CONFIRMED_VIOLATION' | 'DISMISSED_FALSE_POSITIVE' | 'RESTART_REQUESTED' | 'NO_PENALTY';
  type?: 'CONFIRMED_VIOLATION' | 'DISMISSED_FALSE_POSITIVE' | 'RESTART_REQUESTED' | 'NO_PENALTY';
  reason?: string;
  justification?: string;
  evaluatorId: string;
  timestamp: number;
  penaltyPercentage?: number;
  originalScore?: FinalVivaScore;
  adjustedScore?: FinalVivaScore;
}

export interface VivaSession {
  id: string;
  studentId: string;
  startTime: number;
  endTime?: number;
  currentPhase: VivaPhase;
  transcript: TranscriptSegment[];
  turns: VivaTurn[]; // Store Q/A/Evaluation history
  score?: FinalVivaScore;
  originalScore?: FinalVivaScore;
  integrityEvents?: IntegrityEvent[]; // Separately stored integrity risk events
  activeQuestion?: Question; // Persisted current active question awaiting student answer
  status?: SessionStatus;
  terminationReason?: string;
  terminatedDevice?: DeviceType;
  mandatoryReview?: boolean;
  enforcementStage?: EnforcementStage;
  incidentCount?: number;
  deviceHistory?: DeviceAvailabilityEvent[];
  recoveryDeadline?: number | null;
  facultyDecision?: SessionFacultyDecision;
  phaseHistory?: PhaseTransitionRecord[];
  depthTopicSelection?: {
    topic: string;
    reason: string;
    rationale?: string;
    timestamp: number;
    scores?: Record<string, number>;
    candidateScores?: Record<string, unknown>;
  };
  completedPhases?: VivaPhase[];
  isInterrupted?: boolean;
  cameraRequired?: boolean;
}

export interface Viva {
  id: string;
  title: string;
  durationMinutes: number;
  subjects: string[];
}

