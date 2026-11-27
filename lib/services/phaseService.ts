import { VivaPhase } from '../types';

export interface PhaseConfig {
  phase: VivaPhase;
  name: string;
  startMs: number;
  endMs: number;
  description: string;
}

export const VIVA_TOTAL_DURATION_MS = 15 * 60 * 1000; // 15 minutes (900,000 ms)
export const SCORING_START_MS = 14.5 * 60 * 1000; // 14:30 (870,000 ms)

export const PHASE_SCHEDULE: PhaseConfig[] = [
  {
    phase: 'WARMUP',
    name: 'Warmup',
    startMs: 0,
    endMs: 1 * 60 * 1000, // 01:00 (60,000 ms)
    description: 'Greet student, confirm identity, explain rules, and ask project opener.',
  },
  {
    phase: 'FUNDAMENTALS',
    name: 'Fundamentals',
    startMs: 1 * 60 * 1000,
    endMs: 5 * 60 * 1000, // 05:00 (300,000 ms)
    description: 'Ask 2-3 core concept questions with meaningful follow-up probes.',
  },
  {
    phase: 'DEPTH',
    name: 'Depth',
    startMs: 5 * 60 * 1000,
    endMs: 10 * 60 * 1000, // 10:00 (600,000 ms)
    description: "Identify student's strongest demonstrated topic and probe why/what-if questions.",
  },
  {
    phase: 'APPLIED_PROBLEM',
    name: 'Applied Problem',
    startMs: 10 * 60 * 1000,
    endMs: 13 * 60 * 1000, // 13:00 (780,000 ms)
    description: 'Present a technical scenario or debugging problem to reason aloud.',
  },
  {
    phase: 'WRAPUP',
    name: 'Wrapup',
    startMs: 13 * 60 * 1000,
    endMs: 14.5 * 60 * 1000, // 14:30 (870,000 ms)
    description: 'Ask for closing thoughts/additions and conclude politely.',
  },
  {
    phase: 'SCORING',
    name: 'Scoring',
    startMs: 14.5 * 60 * 1000,
    endMs: 15 * 60 * 1000, // 15:00 (900,000 ms)
    description: 'Stop accepting new answers, finalize transcript, and compute rubric score.',
  },
];

export const ALL_SIX_PHASES: VivaPhase[] = [
  'WARMUP',
  'FUNDAMENTALS',
  'DEPTH',
  'APPLIED_PROBLEM',
  'WRAPUP',
  'SCORING',
];

export class PhaseService {
  /**
   * Normalize phase string (e.g. legacy 'APPLIED' -> 'APPLIED_PROBLEM')
   */
  normalizePhase(phase: string | undefined): VivaPhase {
    if (!phase) return 'WARMUP';
    if (phase === 'APPLIED') return 'APPLIED_PROBLEM';
    if (phase === 'COMPLETE') return 'COMPLETE';
    const match = ALL_SIX_PHASES.find(p => p === phase);
    return match || 'WARMUP';
  }

  /**
   * Calculate current phase authoritatively from session start time and current time.
   */
  calculatePhase(startTime: number, currentTime?: number): VivaPhase {
    const now = currentTime !== undefined ? currentTime : Date.now();
    const elapsedMs = Math.max(0, now - startTime);

    if (elapsedMs >= VIVA_TOTAL_DURATION_MS) {
      return 'COMPLETE';
    }
    if (elapsedMs >= 870 * 1000) { // 14:30
      return 'SCORING';
    }
    if (elapsedMs >= 780 * 1000) { // 13:00
      return 'WRAPUP';
    }
    if (elapsedMs >= 600 * 1000) { // 10:00
      return 'APPLIED_PROBLEM';
    }
    if (elapsedMs >= 300 * 1000) { // 05:00
      return 'DEPTH';
    }
    if (elapsedMs >= 60 * 1000) { // 01:00
      return 'FUNDAMENTALS';
    }
    return 'WARMUP';
  }

  /**
   * Calculate remaining time in milliseconds before total 15-minute viva expires.
   */
  calculateRemainingMs(startTime: number, currentTime?: number): number {
    const now = currentTime !== undefined ? currentTime : Date.now();
    const deadline = startTime + VIVA_TOTAL_DURATION_MS;
    return Math.max(0, deadline - now);
  }

  /**
   * Check if session has reached the scoring cutoff (14:30).
   * Once in SCORING or beyond, no new interview answers may be submitted.
   */
  isPastAnswerCutoff(startTime: number, currentTime?: number): boolean {
    const now = currentTime !== undefined ? currentTime : Date.now();
    return (now - startTime) >= SCORING_START_MS;
  }

  /**
   * Get phase configuration for a given phase
   */
  getPhaseConfig(phase: VivaPhase): PhaseConfig | undefined {
    const norm = this.normalizePhase(phase);
    return PHASE_SCHEDULE.find(p => p.phase === norm);
  }

  /**
   * Get formatted elapsed time MM:SS
   */
  formatElapsed(elapsedMs: number): string {
    const totalSeconds = Math.floor(elapsedMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }
}

export const phaseService = new PhaseService();

export const VIVA_DURATION_MS = VIVA_TOTAL_DURATION_MS;
export const ANSWER_CUTOFF_MS = SCORING_START_MS;

export const calculatePhase = (startTime: number, currentTime?: number): VivaPhase =>
  phaseService.calculatePhase(startTime, currentTime);

export const calculateRemainingMs = (startTime: number, currentTime?: number): number =>
  phaseService.calculateRemainingMs(startTime, currentTime);

export const isPastAnswerCutoff = (startTime: number, currentTime?: number): boolean =>
  phaseService.isPastAnswerCutoff(startTime, currentTime);
