import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {
  VivaSession,
  VivaTurn,
  IntegrityEvent,
  FacultyReview,
  TranscriptSegment,
  SessionStatus,
  EnforcementStage,
  DeviceType,
  DeviceAvailabilityEvent,
  SessionFacultyDecision,
  FinalVivaScore,
  VivaPhase,
  PhaseTransitionRecord,
  TurnFacultyOverride,
} from '../types';
import { StorageResult } from '../services/sessionStorage';
import { scoringService } from '../services/scoringService';
import { interviewerService } from '../services/interviewerService';
import { integrityPolicyService } from '../services/integrityPolicyService';
import { phaseService } from '../services/phaseService';

const VIVA_DURATION_MS = 15 * 60 * 1000;

export class ServerDatabase {
  private db: DatabaseSync;
  private dbPath: string;

  constructor(customPath?: string) {
    const isTest = process.env.NODE_ENV === 'test' || process.env.STORAGE_BACKEND === 'memory';
    this.dbPath = customPath || (isTest ? ':memory:' : (process.env.DATABASE_PATH || './data/viva.db'));

    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(this.dbPath));
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    this.db = new DatabaseSync(this.dbPath);
    this.init();
  }

  private init(): void {
    // Enable foreign keys and write-ahead logging (WAL) for concurrency
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (this.dbPath !== ':memory:') {
      try {
        this.db.exec('PRAGMA journal_mode = WAL;');
        this.db.exec('PRAGMA synchronous = NORMAL;');
      } catch (err) {
        console.warn('[ServerDB] Note on WAL mode pragma:', err);
      }
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        start_time INTEGER NOT NULL,
        end_time INTEGER,
        current_phase TEXT NOT NULL,
        score_json TEXT,
        active_question_json TEXT,
        status TEXT DEFAULT 'IN_PROGRESS',
        termination_reason TEXT,
        terminated_device TEXT,
        mandatory_review INTEGER DEFAULT 0,
        enforcement_stage TEXT DEFAULT 'NORMAL',
        incident_count INTEGER DEFAULT 0,
        device_history_json TEXT,
        recovery_deadline INTEGER,
        faculty_decision_json TEXT,
        original_score_json TEXT,
        phase_history_json TEXT,
        depth_topic_selection_json TEXT,
        camera_required INTEGER DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turns (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        question_id TEXT NOT NULL,
        question_json TEXT NOT NULL,
        answer_text TEXT,
        evaluation_json TEXT,
        timestamp INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS transcripts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        speaker TEXT NOT NULL,
        text TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        turn_id TEXT,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS integrity_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        description TEXT NOT NULL,
        evidence TEXT,
        duration_ms INTEGER,
        reviewed INTEGER NOT NULL DEFAULT 0,
        faculty_decision TEXT,
        faculty_review_json TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_student_id ON sessions(student_id);
      CREATE INDEX IF NOT EXISTS idx_turns_session_id ON turns(session_id);
      CREATE INDEX IF NOT EXISTS idx_transcripts_session_id ON transcripts(session_id);
      CREATE INDEX IF NOT EXISTS idx_integrity_events_session_id ON integrity_events(session_id);
    `);

    // Migration helper for existing databases
    const addCol = (col: string, def: string) => {
      try {
        this.db.exec(`ALTER TABLE sessions ADD COLUMN ${col} ${def};`);
      } catch {
        // Column already exists or pragma ignored
      }
    };
    addCol('status', "TEXT DEFAULT 'IN_PROGRESS'");
    addCol('termination_reason', 'TEXT');
    addCol('terminated_device', 'TEXT');
    addCol('mandatory_review', 'INTEGER DEFAULT 0');
    addCol('enforcement_stage', "TEXT DEFAULT 'NORMAL'");
    addCol('incident_count', 'INTEGER DEFAULT 0');
    addCol('device_history_json', 'TEXT');
    addCol('recovery_deadline', 'INTEGER');
    addCol('faculty_decision_json', 'TEXT');
    addCol('original_score_json', 'TEXT');
    addCol('phase_history_json', 'TEXT');
    addCol('depth_topic_selection_json', 'TEXT');
    addCol('camera_required', 'INTEGER DEFAULT 1');

    const addColTurns = (col: string, def: string) => {
      try {
        this.db.exec(`ALTER TABLE turns ADD COLUMN ${col} ${def};`);
      } catch {
        // Column already exists or pragma ignored
      }
    };
    addColTurns('phase', 'TEXT');
    addColTurns('elapsed_ms', 'INTEGER');
    addColTurns('faculty_override_json', 'TEXT');
  }

  public getSession(id: string): VivaSession | null {
    if (!id) return null;

    const sessionRow = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!sessionRow) return null;

    const turnRows = this.db.prepare('SELECT * FROM turns WHERE session_id = ? ORDER BY turn_index ASC, timestamp ASC').all(id) as Record<string, unknown>[];
    const turns: VivaTurn[] = turnRows.map(row => {
      let question;
      try {
        question = JSON.parse(row.question_json as string);
      } catch {
        question = { id: row.question_id as string, text: 'Unknown Question', subject: '', topic: '', difficulty: 'medium', expectedConcepts: [] };
      }

      let evaluation;
      if (row.evaluation_json) {
        try {
          evaluation = JSON.parse(row.evaluation_json as string);
        } catch {
          evaluation = undefined;
        }
      }

      // If evaluation is missing from the database record, compute it fresh
      if (!evaluation && row.answer_text && question) {
        try {
          evaluation = interviewerService.evaluateAnswer(row.answer_text as string, question, row.id as string);
        } catch {
          evaluation = undefined;
        }
      }

      const turnStartTime = Number(sessionRow.start_time);
      const turnTimestamp = Number(row.timestamp);
      const turnElapsedMs = row.elapsed_ms !== null && row.elapsed_ms !== undefined
        ? Number(row.elapsed_ms)
        : Math.max(0, turnTimestamp - turnStartTime);
      const turnPhase = (row.phase as VivaPhase) || question.phase || phaseService.calculatePhase(turnStartTime, turnTimestamp);
      const isFollowUp = Boolean(question.isFollowUp || (question.followUpDepth !== undefined && question.followUpDepth > 0));

      let facultyOverride: TurnFacultyOverride | undefined;
      if (row.faculty_override_json) {
        try {
          facultyOverride = JSON.parse(row.faculty_override_json as string);
        } catch {
          facultyOverride = undefined;
        }
      }

      return {
        id: row.id as string,
        question,
        answer: row.answer_text !== null ? {
          text: row.answer_text as string,
          evaluation,
        } : undefined,
        timestamp: turnTimestamp,
        phase: turnPhase,
        elapsedMs: turnElapsedMs,
        isFollowUp,
        depthSelectionReason: (question.depthSelectionReason as string) || undefined,
        facultyOverride,
      };
    });

    const transcriptRows = this.db.prepare('SELECT * FROM transcripts WHERE session_id = ? ORDER BY timestamp ASC').all(id) as Record<string, unknown>[];
    const rawTranscript: TranscriptSegment[] = transcriptRows.map(row => ({
      id: row.id as string,
      speaker: row.speaker as 'AI' | 'STUDENT',
      text: row.text as string,
      timestamp: Number(row.timestamp),
      turnId: row.turn_id ? (row.turn_id as string) : undefined,
    }));

    // Cleanly deduplicate consecutive identical transcript entries from same speaker
    const transcript: TranscriptSegment[] = [];
    for (const seg of rawTranscript) {
      const prev = transcript[transcript.length - 1];
      if (prev && prev.speaker === seg.speaker && prev.text.trim() === seg.text.trim()) {
        continue;
      }
      if (seg.turnId && prev && prev.turnId === seg.turnId && prev.speaker === seg.speaker) {
        continue;
      }
      transcript.push(seg);
    }

    const eventRows = this.db.prepare('SELECT * FROM integrity_events WHERE session_id = ? ORDER BY timestamp ASC').all(id) as Record<string, unknown>[];
    const integrityEvents: IntegrityEvent[] = eventRows.map(row => {
      let facultyReview;
      if (row.faculty_review_json) {
        try {
          facultyReview = JSON.parse(row.faculty_review_json as string);
        } catch {
          facultyReview = undefined;
        }
      }

      return {
        id: row.id as string,
        sessionId: row.session_id as string,
        timestamp: Number(row.timestamp),
        category: row.category as IntegrityEvent['category'],
        severity: row.severity as IntegrityEvent['severity'],
        description: row.description as string,
        evidence: row.evidence ? (row.evidence as string) : undefined,
        durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : undefined,
        reviewed: Number(row.reviewed) === 1,
        facultyDecision: row.faculty_decision ? (row.faculty_decision as string) : undefined,
        facultyReview,
      };
    });

    let score;
    if (sessionRow.score_json) {
      try {
        score = JSON.parse(sessionRow.score_json as string);
      } catch {
        score = undefined;
      }
    }

    const isTerminated = sessionRow.status === 'TERMINATED';
    const isCompleted = !isTerminated && (sessionRow.status === 'COMPLETED' || sessionRow.current_phase === 'COMPLETE' || sessionRow.end_time !== null);
    const currentStatus: SessionStatus = isTerminated
      ? 'TERMINATED'
      : isCompleted
      ? 'COMPLETED'
      : 'IN_PROGRESS';

    let endTime = sessionRow.end_time !== null && sessionRow.end_time !== undefined ? Number(sessionRow.end_time) : undefined;
    if (!endTime && (currentStatus === 'COMPLETED' || currentStatus === 'TERMINATED')) {
      endTime = sessionRow.updated_at ? Number(sessionRow.updated_at) : (Number(sessionRow.start_time) + VIVA_DURATION_MS);
    }

    // If completed or terminated but score is missing, calculate it from actual completed rubric criteria and persist
    if (!score && (currentStatus === 'COMPLETED' || currentStatus === 'TERMINATED') && turns && turns.length > 0) {
      const reconstructed: VivaSession = {
        id: sessionRow.id as string,
        studentId: sessionRow.student_id as string,
        startTime: Number(sessionRow.start_time),
        endTime: endTime || (Number(sessionRow.start_time) + VIVA_DURATION_MS),
        currentPhase: 'COMPLETE',
        status: currentStatus,
        turns,
        transcript,
        integrityEvents,
      };
      const calculated = scoringService.calculateFinalScore(reconstructed);
      if (calculated) {
        score = calculated;
        try {
          this.db.prepare('UPDATE sessions SET score_json = ?, current_phase = ?, status = ?, end_time = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(score), 'COMPLETE', currentStatus, endTime || null, Date.now(), sessionRow.id as string);
        } catch (err) {
          console.warn('[ServerDB] Error updating score_json for finalized session:', err);
        }
      }
    }

    let activeQuestion;
    if (sessionRow.active_question_json) {
      try {
        activeQuestion = JSON.parse(sessionRow.active_question_json as string);
      } catch {
        activeQuestion = undefined;
      }
    }

    let deviceHistory: DeviceAvailabilityEvent[] = [];
    if (sessionRow.device_history_json) {
      try {
        deviceHistory = JSON.parse(sessionRow.device_history_json as string);
      } catch {
        deviceHistory = [];
      }
    }

    let facultyDecision: SessionFacultyDecision | undefined;
    if (sessionRow.faculty_decision_json) {
      try {
        facultyDecision = JSON.parse(sessionRow.faculty_decision_json as string);
      } catch {
        facultyDecision = undefined;
      }
    }

    let originalScore: FinalVivaScore | undefined;
    if (sessionRow.original_score_json) {
      try {
        originalScore = JSON.parse(sessionRow.original_score_json as string);
      } catch {
        originalScore = undefined;
      }
    }

    let phaseHistory: PhaseTransitionRecord[] = [];
    if (sessionRow.phase_history_json) {
      try {
        phaseHistory = JSON.parse(sessionRow.phase_history_json as string);
      } catch {
        phaseHistory = [];
      }
    }

    let depthTopicSelection;
    if (sessionRow.depth_topic_selection_json) {
      try {
        depthTopicSelection = JSON.parse(sessionRow.depth_topic_selection_json as string);
      } catch {
        depthTopicSelection = undefined;
      }
    }

    // Determine completed phases from actual completed turns
    const completedPhases: VivaPhase[] = [];
    if (turns.some(t => t.phase === 'WARMUP' || t.question.phase === 'WARMUP' || t.question.id.startsWith('warmup'))) {
      completedPhases.push('WARMUP');
    }
    if (turns.some(t => t.phase === 'FUNDAMENTALS' || t.question.phase === 'FUNDAMENTALS')) {
      completedPhases.push('FUNDAMENTALS');
    }
    if (turns.some(t => t.phase === 'DEPTH' || t.question.phase === 'DEPTH')) {
      completedPhases.push('DEPTH');
    }
    if (turns.some(t => t.phase === 'APPLIED_PROBLEM' || t.phase === 'APPLIED' || t.question.phase === 'APPLIED_PROBLEM' || t.question.id.startsWith('applied'))) {
      completedPhases.push('APPLIED_PROBLEM');
    }
    if (turns.some(t => t.phase === 'WRAPUP' || t.question.phase === 'WRAPUP' || t.question.id.startsWith('wrapup'))) {
      completedPhases.push('WRAPUP');
    }
    if (currentStatus === 'COMPLETED' || endTime !== undefined || (Date.now() - Number(sessionRow.start_time)) >= 870000) {
      completedPhases.push('SCORING');
    }

    const allSixPhasesCompleted = (['WARMUP', 'FUNDAMENTALS', 'DEPTH', 'APPLIED_PROBLEM', 'WRAPUP', 'SCORING'] as const).every((p: VivaPhase) => completedPhases.includes(p));
    const isInterrupted = currentStatus === 'TERMINATED' || (currentStatus === 'COMPLETED' && !allSixPhasesCompleted);

    if (isInterrupted && score) {
      score.isProvisional = true;
      if (!score.provisionalReason) {
        score.provisionalReason = `Interrupted viva: Concluded after ${completedPhases.length}/6 phases completed`;
      }
    }

    let effectivePhase: VivaPhase;
    if (currentStatus === 'COMPLETED' || currentStatus === 'TERMINATED') {
      effectivePhase = 'COMPLETE';
    } else {
      effectivePhase = phaseService.calculatePhase(Number(sessionRow.start_time), Date.now());
    }

    const now = Date.now();

    // Check if recovery deadline expired on an in-progress session
    if (currentStatus === 'IN_PROGRESS' && sessionRow.recovery_deadline && now >= Number(sessionRow.recovery_deadline)) {
      const termDevice = (sessionRow.terminated_device as DeviceType) || 'camera';
      const reason = (sessionRow.termination_reason as string) || `Required device remained unavailable for 20 continuous seconds. Continuous 20-second recovery window elapsed without ${termDevice} restoration.`;
      this.terminateSession(id, reason, termDevice);
      return this.getSession(id);
    }

    const policyRes = integrityPolicyService.evaluatePolicy({
      integrityEvents,
      status: currentStatus,
      mandatoryReview: Number(sessionRow.mandatory_review) === 1,
      enforcementStage: (sessionRow.enforcement_stage as EnforcementStage) || 'NORMAL',
      facultyDecision,
    });

    return {
      id: sessionRow.id as string,
      studentId: sessionRow.student_id as string,
      startTime: Number(sessionRow.start_time),
      endTime,
      currentPhase: effectivePhase,
      turns,
      transcript,
      integrityEvents,
      score,
      originalScore,
      activeQuestion,
      status: currentStatus,
      terminationReason: sessionRow.termination_reason ? (sessionRow.termination_reason as string) : undefined,
      terminatedDevice: sessionRow.terminated_device ? (sessionRow.terminated_device as DeviceType) : undefined,
      mandatoryReview: policyRes.mandatoryReview,
      enforcementStage: (sessionRow.enforcement_stage as EnforcementStage) || policyRes.stage,
      incidentCount: policyRes.incidentCount,
      deviceHistory,
      recoveryDeadline: sessionRow.recovery_deadline ? Number(sessionRow.recovery_deadline) : null,
      facultyDecision,
      phaseHistory,
      depthTopicSelection,
      completedPhases,
      isInterrupted,
      cameraRequired: sessionRow.camera_required !== null && sessionRow.camera_required !== undefined
        ? Boolean(sessionRow.camera_required)
        : true,
    };
  }

  public getActiveSession(studentId?: string): VivaSession | null {
    const query = studentId
      ? 'SELECT * FROM sessions WHERE student_id = ? ORDER BY start_time DESC'
      : 'SELECT * FROM sessions ORDER BY start_time DESC';
    const params = studentId ? [studentId] : [];

    const rows = this.db.prepare(query).all(...params) as Record<string, unknown>[];
    const now = Date.now();

    for (const row of rows) {
      const isCompleted =
        row.current_phase === 'COMPLETE' ||
        row.end_time !== null ||
        row.status === 'TERMINATED' ||
        row.status === 'COMPLETED';
      if (isCompleted) {
        continue;
      }

      // Check if recovery deadline expired while waiting
      if (row.recovery_deadline && now >= Number(row.recovery_deadline)) {
        this.terminateSession(
          row.id as string,
          'Required device remained unavailable for 20 continuous seconds.',
          (row.terminated_device as DeviceType) || 'camera'
        );
        continue;
      }

      const startTime = Number(row.start_time);
      if (now >= startTime + VIVA_DURATION_MS) {
        // Auto-finalize expired session and calculate rubric score
        const finalizedEndTime = startTime + VIVA_DURATION_MS;
        const s = this.getSession(row.id as string);
        const finalScore = s ? scoringService.calculateFinalScore({ ...s, endTime: finalizedEndTime, currentPhase: 'COMPLETE', status: 'COMPLETED' }) : undefined;
        this.db.prepare('UPDATE sessions SET current_phase = ?, status = ?, end_time = ?, score_json = ?, updated_at = ? WHERE id = ?')
          .run('COMPLETE', 'COMPLETED', finalizedEndTime, finalScore ? JSON.stringify(finalScore) : null, now, row.id as string);
        continue;
      }

      // Valid active unexpired session
      return this.getSession(row.id as string);
    }

    return null;
  }

  public getAllSessions(): VivaSession[] {
    const rows = this.db.prepare('SELECT id FROM sessions ORDER BY start_time DESC').all() as Record<string, unknown>[];
    const sessions: VivaSession[] = [];
    for (const row of rows) {
      const s = this.getSession(row.id as string);
      if (s) sessions.push(s);
    }
    return sessions;
  }

  public saveSession(session: VivaSession): StorageResult {
    try {
      if (!session || !session.id) {
        return { success: false, error: 'Invalid session data: missing ID' };
      }

      const now = Date.now();
      const existing = this.db.prepare(
        'SELECT * FROM sessions WHERE id = ?'
      ).get(session.id) as Record<string, unknown> | undefined;
      const createdAt = existing ? Number(existing.created_at) : (session.startTime || now);

      this.db.exec('BEGIN TRANSACTION;');

      try {
        const isFacultyRestart =
          session.facultyDecision?.type === 'RESTART_REQUESTED' ||
          session.facultyDecision?.decision === 'RESTART_REQUESTED';

        const existingStatus = existing?.status as SessionStatus | undefined;
        let sessionStatus: SessionStatus;
        let finalPhase: VivaPhase;
        let finalEndTime: number | undefined;
        let terminationReason: string | null = null;
        let terminatedDevice: DeviceType | null = null;
        let finalRecoveryDeadline: number | null = null;

        if (!isFacultyRestart && existingStatus === 'TERMINATED') {
          // Authoritative TERMINATED state cannot be reverted by stale client saves
          sessionStatus = 'TERMINATED';
          finalPhase = 'COMPLETE';
          finalEndTime = existing?.end_time ? Number(existing.end_time) : (session.endTime || now);
          terminationReason = (session.terminationReason || existing?.termination_reason || 'Session terminated') as string;
          terminatedDevice = (session.terminatedDevice || existing?.terminated_device || null) as DeviceType | null;
          finalRecoveryDeadline = null;
        } else if (!isFacultyRestart && existingStatus === 'COMPLETED') {
          // Authoritative COMPLETED state cannot be downgraded to IN_PROGRESS or retroactively terminated
          sessionStatus = 'COMPLETED';
          finalPhase = 'COMPLETE';
          finalEndTime = existing?.end_time ? Number(existing.end_time) : (session.endTime || now);
          terminationReason = null;
          terminatedDevice = null;
          finalRecoveryDeadline = null;
        } else {
          const activeDeadline = existing?.recovery_deadline ? Number(existing.recovery_deadline) : session.recoveryDeadline;
          const isRecoveryExpired = Boolean(activeDeadline && now >= Number(activeDeadline));
          const isTerminated = session.status === 'TERMINATED' || session.enforcementStage === 'TERMINATED' || isRecoveryExpired;
          const sessionStartTime = Number(session.startTime || existing?.start_time || now);
          const elapsedMs = Math.max(0, now - sessionStartTime);
          const isExpired = elapsedMs >= VIVA_DURATION_MS;

          const isCompleted = !isTerminated && (
            isExpired ||
            session.status === 'COMPLETED' ||
            session.currentPhase === 'COMPLETE' ||
            (session.endTime !== null && session.endTime !== undefined)
          );
          sessionStatus = isTerminated
            ? 'TERMINATED'
            : isCompleted
            ? 'COMPLETED'
            : 'IN_PROGRESS';

          if (isTerminated || isCompleted) {
            finalPhase = 'COMPLETE';
          } else {
            finalPhase = phaseService.calculatePhase(sessionStartTime, now);
          }

          finalEndTime = (isTerminated || isCompleted)
            ? (session.endTime || (existing?.end_time ? Number(existing.end_time) : (isExpired ? (sessionStartTime + VIVA_DURATION_MS) : now)))
            : (session.endTime ?? undefined);

          terminationReason = isTerminated
            ? ((session.terminationReason as string) || (existing?.termination_reason as string) || `Required device remained unavailable for 20 continuous seconds. Continuous 20-second recovery window elapsed without camera restoration.`)
            : (session.terminationReason ?? null);

          let finalTerminatedDevice: DeviceType | null = null;
          if (session.terminatedDevice !== undefined) {
            finalTerminatedDevice = session.terminatedDevice;
          } else if (session.recoveryDeadline === null) {
            finalTerminatedDevice = null;
          } else if (isTerminated) {
            finalTerminatedDevice = (existing?.terminated_device as DeviceType) || 'camera';
          } else if (session.recoveryDeadline && now < Number(session.recoveryDeadline)) {
            finalTerminatedDevice = (existing?.terminated_device as DeviceType) || null;
          }
          terminatedDevice = finalTerminatedDevice;

          if (isTerminated) {
            finalRecoveryDeadline = null;
          } else if (session.recoveryDeadline !== undefined) {
            finalRecoveryDeadline = session.recoveryDeadline;
          } else if (existing?.recovery_deadline) {
            finalRecoveryDeadline = Number(existing.recovery_deadline);
          }
        }

        if (sessionStatus === 'COMPLETED' && !session.score) {
          if (existing?.score_json) {
            try {
              session.score = JSON.parse(existing.score_json as string);
            } catch {
              // Recompute below if parse fails
            }
          }
          if (!session.score) {
            const calculated = scoringService.calculateFinalScore({
              ...session,
              endTime: finalEndTime,
              currentPhase: 'COMPLETE',
              status: 'COMPLETED',
            });
            if (calculated) {
              session.score = calculated;
            }
          }
        } else if (sessionStatus === 'TERMINATED' && !session.score) {
          if (existing?.score_json) {
            try {
              session.score = JSON.parse(existing.score_json as string);
            } catch {
              // ignore
            }
          }
          if (!session.score && session.turns && session.turns.length > 0) {
            const calculated = scoringService.calculateFinalScore({
              ...session,
              endTime: finalEndTime,
              currentPhase: 'COMPLETE',
              status: 'TERMINATED',
            });
            if (calculated) {
              session.score = calculated;
            }
          }
        }

        // Authoritatively compute policy state
        const policyRes = integrityPolicyService.evaluatePolicy({
          ...session,
          status: sessionStatus,
        });
        const enforcementStage: EnforcementStage = sessionStatus === 'TERMINATED'
          ? 'TERMINATED'
          : (session.enforcementStage || policyRes.stage);

        const mandatoryReview = session.facultyDecision
          ? ((session.facultyDecision.type === 'CONFIRMED_VIOLATION' || session.facultyDecision.decision === 'CONFIRMED_VIOLATION') ? 1 : 0)
          : (sessionStatus === 'TERMINATED' ? 1 : (policyRes.mandatoryReview ? 1 : 0));

        const incidentCount = policyRes.incidentCount;

        // Preserve original score
        let originalScoreJson = session.originalScore ? JSON.stringify(session.originalScore) : null;
        if (!originalScoreJson && existing && existing.original_score_json) {
          originalScoreJson = existing.original_score_json as string;
        }

        // Audit phase transitions
        let phaseHistory: PhaseTransitionRecord[] = [];
        if (existing?.phase_history_json) {
          try {
            phaseHistory = JSON.parse(existing.phase_history_json as string);
          } catch {
            phaseHistory = [];
          }
        }
        if (session.phaseHistory && Array.isArray(session.phaseHistory)) {
          for (const ph of session.phaseHistory) {
            const phPhase = ph.phase || ph.toPhase;
            if (!phaseHistory.some(p => (p.phase || p.toPhase) === phPhase)) {
              phaseHistory.push(ph);
            }
          }
        }

        const prevPhase = (existing?.current_phase as VivaPhase) || (session.currentPhase as VivaPhase) || 'WARMUP';
        const sessionStartTime = Number(session.startTime || existing?.start_time || now);
        if (existing && prevPhase !== finalPhase) {
          const transitionRecord: PhaseTransitionRecord = {
            phase: finalPhase,
            fromPhase: prevPhase,
            toPhase: finalPhase,
            timestamp: now,
            enteredAt: now,
            elapsedMs: Math.max(0, now - sessionStartTime),
            reason: `Authoritative server phase transition from ${prevPhase} to ${finalPhase}`,
          };
          if (!phaseHistory.some(p => (p.phase || p.toPhase) === finalPhase && Math.abs((p.timestamp || p.enteredAt || 0) - now) < 1000)) {
            phaseHistory.push(transitionRecord);
          }
        } else if (!existing) {
          // If first insert, record the authoritative phase
          const initialRecord: PhaseTransitionRecord = {
            phase: finalPhase,
            fromPhase: 'WARMUP',
            toPhase: finalPhase,
            timestamp: now,
            enteredAt: now,
            elapsedMs: Math.max(0, now - sessionStartTime),
            reason: finalPhase === 'WARMUP' ? 'Session started' : `Initial authoritative phase calculated as ${finalPhase}`,
          };
          if (!phaseHistory.some(p => (p.phase || p.toPhase) === finalPhase)) {
            phaseHistory.push(initialRecord);
          }
        }

        const depthTopicSelectionJson = session.depthTopicSelection
          ? JSON.stringify(session.depthTopicSelection)
          : (existing?.depth_topic_selection_json ? (existing.depth_topic_selection_json as string) : null);

        // A monitored session cannot switch itself to audio-only mode to evade monitoring
        let cameraRequired: number;
        if (existing && existing.camera_required !== null && existing.camera_required !== undefined) {
          // If session was already established as monitored (1), student cannot downgrade it to audio-only (0)
          cameraRequired = Number(existing.camera_required) === 1
            ? 1
            : (session.cameraRequired === true ? 1 : 0);
        } else {
          // New session: monitored by default unless explicitly configured as audio-only (cameraRequired: false)
          cameraRequired = session.cameraRequired === false ? 0 : 1;
        }

        // 1. Upsert session row
        const sessionStmt = this.db.prepare(`
          INSERT INTO sessions (
            id, student_id, start_time, end_time, current_phase, score_json, active_question_json,
            status, termination_reason, terminated_device, mandatory_review, enforcement_stage,
            incident_count, device_history_json, recovery_deadline, faculty_decision_json, original_score_json,
            phase_history_json, depth_topic_selection_json, camera_required,
            created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            student_id = excluded.student_id,
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            current_phase = excluded.current_phase,
            score_json = excluded.score_json,
            active_question_json = excluded.active_question_json,
            status = excluded.status,
            termination_reason = excluded.termination_reason,
            terminated_device = excluded.terminated_device,
            mandatory_review = excluded.mandatory_review,
            enforcement_stage = excluded.enforcement_stage,
            incident_count = excluded.incident_count,
            device_history_json = excluded.device_history_json,
            recovery_deadline = excluded.recovery_deadline,
            faculty_decision_json = excluded.faculty_decision_json,
            original_score_json = excluded.original_score_json,
            phase_history_json = excluded.phase_history_json,
            depth_topic_selection_json = excluded.depth_topic_selection_json,
            camera_required = excluded.camera_required,
            updated_at = excluded.updated_at
        `);

        sessionStmt.run(
          session.id,
          session.studentId || 'unknown-student',
          session.startTime || now,
          finalEndTime ?? null,
          finalPhase,
          session.score ? JSON.stringify(session.score) : null,
          session.activeQuestion ? JSON.stringify(session.activeQuestion) : null,
          sessionStatus,
          terminationReason,
          terminatedDevice,
          mandatoryReview,
          enforcementStage,
          incidentCount,
          session.deviceHistory ? JSON.stringify(session.deviceHistory) : null,
          finalRecoveryDeadline,
          session.facultyDecision ? JSON.stringify(session.facultyDecision) : null,
          originalScoreJson,
          JSON.stringify(phaseHistory),
          depthTopicSelectionJson,
          cameraRequired,
          createdAt,
          now
        );

        // 2. Turns (deduplicate by turn.id)
        if (Array.isArray(session.turns)) {
          const seenTurnIds = new Set<string>();
          let turnIdx = 0;
          const turnStmt = this.db.prepare(`
            INSERT INTO turns (id, session_id, turn_index, question_id, question_json, answer_text, evaluation_json, timestamp, phase, elapsed_ms, faculty_override_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              session_id = excluded.session_id,
              turn_index = excluded.turn_index,
              question_id = excluded.question_id,
              question_json = excluded.question_json,
              answer_text = excluded.answer_text,
              evaluation_json = excluded.evaluation_json,
              timestamp = excluded.timestamp,
              phase = excluded.phase,
              elapsed_ms = excluded.elapsed_ms,
              faculty_override_json = COALESCE(excluded.faculty_override_json, turns.faculty_override_json)
          `);

          for (const turn of session.turns) {
            if (turn && turn.id && !seenTurnIds.has(turn.id)) {
              seenTurnIds.add(turn.id);
              const tStartTime = Number(session.startTime || now);
              const tTime = turn.timestamp || now;
              const tPhase = turn.phase || turn.question?.phase || phaseService.calculatePhase(tStartTime, tTime);
              const tElapsed = turn.elapsedMs !== undefined ? turn.elapsedMs : Math.max(0, tTime - tStartTime);
              turnStmt.run(
                turn.id,
                session.id,
                turnIdx++,
                turn.question?.id || 'unknown-q',
                JSON.stringify(turn.question || {}),
                turn.answer?.text ?? null,
                turn.answer?.evaluation ? JSON.stringify(turn.answer.evaluation) : null,
                tTime,
                tPhase,
                tElapsed,
                turn.facultyOverride ? JSON.stringify(turn.facultyOverride) : null
              );
            }
          }
        }

        // 3. Transcript (deduplicate by segment.id)
        if (Array.isArray(session.transcript)) {
          const seenTranscriptIds = new Set<string>();
          const transcriptStmt = this.db.prepare(`
            INSERT INTO transcripts (id, session_id, speaker, text, timestamp, turn_id)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              session_id = excluded.session_id,
              speaker = excluded.speaker,
              text = excluded.text,
              timestamp = excluded.timestamp,
              turn_id = excluded.turn_id
          `);

          for (const seg of session.transcript) {
            if (seg && seg.id && !seenTranscriptIds.has(seg.id)) {
              seenTranscriptIds.add(seg.id);
              transcriptStmt.run(
                seg.id,
                session.id,
                seg.speaker,
                seg.text || '',
                seg.timestamp || now,
                seg.turnId ?? null
              );
            }
          }
        }

        // 4. Integrity events (deduplicate by event.id)
        if (Array.isArray(session.integrityEvents)) {
          const seenEventIds = new Set<string>();
          const eventStmt = this.db.prepare(`
            INSERT INTO integrity_events (id, session_id, timestamp, category, severity, description, evidence, duration_ms, reviewed, faculty_decision, faculty_review_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              session_id = excluded.session_id,
              timestamp = excluded.timestamp,
              category = excluded.category,
              severity = excluded.severity,
              description = excluded.description,
              evidence = excluded.evidence,
              duration_ms = excluded.duration_ms,
              reviewed = CASE WHEN integrity_events.reviewed = 1 THEN 1 ELSE excluded.reviewed END,
              faculty_decision = COALESCE(integrity_events.faculty_decision, excluded.faculty_decision),
              faculty_review_json = COALESCE(integrity_events.faculty_review_json, excluded.faculty_review_json)
          `);

          for (const evt of session.integrityEvents) {
            if (evt && evt.id && !seenEventIds.has(evt.id)) {
              seenEventIds.add(evt.id);
              eventStmt.run(
                evt.id,
                session.id,
                evt.timestamp || now,
                evt.category,
                evt.severity,
                evt.description || '',
                evt.evidence ?? null,
                evt.durationMs ?? null,
                evt.reviewed ? 1 : 0,
                evt.facultyDecision ?? null,
                evt.facultyReview ? JSON.stringify(evt.facultyReview) : null,
                evt.timestamp || now
              );
            }
          }
        }

        this.db.exec('COMMIT;');
        return { success: true };
      } catch (txErr) {
        this.db.exec('ROLLBACK;');
        throw txErr;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Database write error';
      console.error('[ServerDB] Error saving session:', err);
      return { success: false, error: msg };
    }
  }

  public saveTurn(sessionId: string, turn: VivaTurn): StorageResult {
    if (!sessionId || !turn || !turn.id) {
      return { success: false, error: 'Invalid session ID or turn' };
    }

    try {
      const sessionRow = this.db.prepare('SELECT id, start_time, status, recovery_deadline, terminated_device, termination_reason FROM sessions WHERE id = ?').get(sessionId) as {
        id: string;
        start_time?: number;
        status?: string;
        recovery_deadline?: number;
        terminated_device?: string;
        termination_reason?: string;
      } | undefined;
      if (!sessionRow) {
        return { success: false, error: `Session not found: ${sessionId}` };
      }

      const now = Date.now();

      // Check if session is already terminated or completed
      if (sessionRow.status === 'TERMINATED' || sessionRow.status === 'COMPLETED') {
        return { success: false, error: `Cannot submit turn: Session is ${sessionRow.status.toLowerCase()}` };
      }

      // Check if recovery deadline expired
      if (sessionRow.recovery_deadline && now >= Number(sessionRow.recovery_deadline)) {
        const dev = (sessionRow.terminated_device as DeviceType) || 'camera';
        const reason = sessionRow.termination_reason || `Continuous 20-second recovery window elapsed without ${dev} restoration.`;
        this.terminateSession(sessionId, reason, dev);
        return { success: false, error: `Cannot submit turn: Session terminated because ${dev} recovery deadline elapsed` };
      }

      // Check if recovery is currently pending
      if (sessionRow.recovery_deadline && now < Number(sessionRow.recovery_deadline)) {
        return { success: false, error: 'Cannot submit turn: Device recovery is currently pending' };
      }

      const turnStartTime = Number(sessionRow.start_time || now);
      const tTime = turn.timestamp || now;
      const turnPhase = turn.phase || turn.question?.phase || phaseService.calculatePhase(turnStartTime, tTime);
      const turnElapsedMs = turn.elapsedMs !== undefined ? turn.elapsedMs : Math.max(0, tTime - turnStartTime);

      // Check if turn already exists to prevent duplicate submission
      const existing = this.db.prepare('SELECT id FROM turns WHERE id = ?').get(turn.id);
      if (existing) {
        this.db.prepare(`
          UPDATE turns SET
            answer_text = ?,
            evaluation_json = ?,
            timestamp = ?,
            phase = COALESCE(?, phase),
            elapsed_ms = COALESCE(?, elapsed_ms),
            faculty_override_json = COALESCE(?, faculty_override_json)
          WHERE id = ?
        `).run(
          turn.answer?.text ?? null,
          turn.answer?.evaluation ? JSON.stringify(turn.answer.evaluation) : null,
          tTime,
          turnPhase,
          turnElapsedMs,
          turn.facultyOverride ? JSON.stringify(turn.facultyOverride) : null,
          turn.id
        );
        return { success: true };
      }

      const countRow = this.db.prepare('SELECT COUNT(*) as count FROM turns WHERE session_id = ?').get(sessionId) as { count: number };
      const turnIndex = countRow ? countRow.count : 0;

      const insertStmt = this.db.prepare(`
        INSERT INTO turns (id, session_id, turn_index, question_id, question_json, answer_text, evaluation_json, timestamp, phase, elapsed_ms, faculty_override_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insertStmt.run(
        turn.id,
        sessionId,
        turnIndex,
        turn.question?.id || 'unknown-q',
        JSON.stringify(turn.question || {}),
        turn.answer?.text ?? null,
        turn.answer?.evaluation ? JSON.stringify(turn.answer.evaluation) : null,
        tTime,
        turnPhase,
        turnElapsedMs,
        turn.facultyOverride ? JSON.stringify(turn.facultyOverride) : null
      );

      this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error saving turn';
      console.error('[ServerDB] Error in saveTurn:', err);
      return { success: false, error: msg };
    }
  }

  public saveIntegrityEvent(sessionId: string, event: IntegrityEvent): StorageResult {
    if (!sessionId || !event || !event.id) {
      return { success: false, error: 'Invalid session ID or integrity event' };
    }

    try {
      const sessionRow = this.db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId);
      if (!sessionRow) {
        return { success: false, error: `Session not found: ${sessionId}` };
      }

      const now = Date.now();

      // Deduplicate overlapping WINDOW_BLUR if TAB_HIDDEN was just recorded within 2000ms
      if (event.category === 'WINDOW_BLUR') {
        const recentTab = this.db.prepare(
          'SELECT id, timestamp FROM integrity_events WHERE session_id = ? AND category = ? ORDER BY timestamp DESC LIMIT 1'
        ).get(sessionId, 'TAB_HIDDEN') as { id: string; timestamp: number } | undefined;
        if (recentTab && Math.abs((event.timestamp || now) - Number(recentTab.timestamp)) < 2000) {
          return { success: true };
        }
      }

      const stmt = this.db.prepare(`
        INSERT INTO integrity_events (id, session_id, timestamp, category, severity, description, evidence, duration_ms, reviewed, faculty_decision, faculty_review_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          timestamp = excluded.timestamp,
          category = excluded.category,
          severity = excluded.severity,
          description = excluded.description,
          evidence = excluded.evidence,
          duration_ms = excluded.duration_ms,
          reviewed = CASE WHEN integrity_events.reviewed = 1 THEN 1 ELSE excluded.reviewed END,
          faculty_decision = COALESCE(integrity_events.faculty_decision, excluded.faculty_decision),
          faculty_review_json = COALESCE(integrity_events.faculty_review_json, excluded.faculty_review_json)
      `);

      stmt.run(
        event.id,
        sessionId,
        event.timestamp || now,
        event.category,
        event.severity,
        event.description || '',
        event.evidence ?? null,
        event.durationMs ?? null,
        event.reviewed ? 1 : 0,
        event.facultyDecision ?? null,
        event.facultyReview ? JSON.stringify(event.facultyReview) : null,
        now
      );

      // Re-evaluate session policy atomically
      const currentSession = this.getSession(sessionId);
      if (currentSession) {
        const policyRes = integrityPolicyService.evaluatePolicy(currentSession);
        this.db.prepare(
          'UPDATE sessions SET incident_count = ?, enforcement_stage = ?, mandatory_review = ?, updated_at = ? WHERE id = ?'
        ).run(
          policyRes.incidentCount,
          policyRes.stage,
          policyRes.mandatoryReview ? 1 : 0,
          now,
          sessionId
        );
      }

      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error saving integrity event';
      console.error('[ServerDB] Error in saveIntegrityEvent:', err);
      return { success: false, error: msg };
    }
  }

  public saveDeviceEvent(
    sessionId: string,
    deviceEvent: DeviceAvailabilityEvent
  ): StorageResult<{ recoveryDeadline?: number | null; remainingMs?: number; session?: VivaSession }> {
    const existing = this.getSession(sessionId);
    if (!existing) {
      return { success: false, error: `Session not found: ${sessionId}` };
    }

    // Completed or already terminated sessions must not be mutated by late device events
    if (existing.status === 'COMPLETED' || existing.status === 'TERMINATED') {
      return {
        success: true,
        data: {
          recoveryDeadline: null,
          remainingMs: 0,
          session: existing,
        },
      };
    }

    const now = Date.now();
    const history: DeviceAvailabilityEvent[] = Array.isArray(existing.deviceHistory) ? [...existing.deviceHistory] : [];
    let recoveryDeadline = existing.recoveryDeadline;

    const isUnavailable = deviceEvent.status === 'UNAVAILABLE' || deviceEvent.state === 'UNAVAILABLE';
    const isRestored = deviceEvent.status === 'RESTORED' || deviceEvent.state === 'RESTORED';

    // Deduplicate rapid identical device events for same device, status, and reason within 3000ms
    const lastEvent = history[history.length - 1];
    const isDuplicate = lastEvent &&
      lastEvent.device === deviceEvent.device &&
      lastEvent.status === deviceEvent.status &&
      lastEvent.reason === deviceEvent.reason &&
      Math.abs((deviceEvent.timestamp || now) - (lastEvent.timestamp || now)) < 3000;

    if (isDuplicate) {
      return {
        success: true,
        data: {
          recoveryDeadline: existing.recoveryDeadline,
          remainingMs: existing.recoveryDeadline ? Math.max(0, existing.recoveryDeadline - now) : 0,
          session: existing,
        },
      };
    }

    const isCameraOnAudioOnly = deviceEvent.device === 'camera' && existing.cameraRequired === false;

    if (isUnavailable) {
      if (!isCameraOnAudioOnly) {
        // Pin recovery deadline to initial interruption timestamp
        if (!recoveryDeadline || recoveryDeadline <= 0) {
          recoveryDeadline = now + 20000;
        }
        deviceEvent.deadline = recoveryDeadline;
        existing.terminatedDevice = deviceEvent.device;
      }
      history.push(deviceEvent);
    } else if (isRestored) {
      if (!isCameraOnAudioOnly) {
        recoveryDeadline = null;
        existing.terminatedDevice = undefined;
      }
      history.push(deviceEvent);
    }

    existing.deviceHistory = history;
    existing.recoveryDeadline = recoveryDeadline;

    // Check if recovery deadline elapsed
    if (recoveryDeadline && now >= recoveryDeadline && !isCameraOnAudioOnly) {
      const termRes = this.terminateSession(
        sessionId,
        `Required device remained unavailable for 20 continuous seconds. Continuous 20-second recovery window elapsed without ${deviceEvent.device} restoration.`,
        deviceEvent.device
      );
      return {
        success: true,
        data: {
          recoveryDeadline: null,
          remainingMs: 0,
          session: termRes.data,
        },
      };
    }

    this.saveSession(existing);
    const remainingMs = recoveryDeadline ? Math.max(0, recoveryDeadline - now) : undefined;
    return {
      success: true,
      data: {
        recoveryDeadline,
        remainingMs,
        session: this.getSession(sessionId) || existing,
      },
    };
  }

  public terminateSession(
    sessionId: string,
    reason: string,
    device?: DeviceType
  ): StorageResult<VivaSession> {
    const existingRow = this.db.prepare('SELECT status FROM sessions WHERE id = ?').get(sessionId) as { status?: string } | undefined;
    if (existingRow && existingRow.status === 'TERMINATED') {
      const full = this.getSession(sessionId);
      if (full) return { success: true, data: full };
    }

    const now = Date.now();
    // Fast authoritative status change to prevent recursive recovery-check loops and race conditions
    this.db.prepare(`
      UPDATE sessions 
      SET status = 'TERMINATED',
          current_phase = 'COMPLETE',
          recovery_deadline = NULL,
          termination_reason = COALESCE(termination_reason, ?),
          terminated_device = COALESCE(terminated_device, ?),
          mandatory_review = 1,
          enforcement_stage = 'TERMINATED',
          updated_at = ?
      WHERE id = ? AND status != 'COMPLETED'
    `).run(reason, device ?? null, now, sessionId);

    const existing = this.getSession(sessionId);
    if (!existing) {
      return { success: false, error: `Session not found: ${sessionId}` };
    }

    // If session is already COMPLETED, a device failure cannot retroactively terminate it
    if (existing.status === 'COMPLETED') {
      return { success: true, data: existing };
    }

    const calculatedScore = existing.score || (scoringService.calculateFinalScore(existing) || undefined);
    if (calculatedScore) {
      calculatedScore.isProvisional = true;
      if (!calculatedScore.provisionalReason) {
        calculatedScore.provisionalReason = reason;
      }
    }

    const updated: VivaSession = {
      ...existing,
      status: 'TERMINATED',
      currentPhase: 'COMPLETE',
      endTime: existing.endTime || now,
      terminationReason: reason,
      terminatedDevice: device,
      mandatoryReview: true,
      enforcementStage: 'TERMINATED',
      recoveryDeadline: null,
      score: calculatedScore,
    };

    const res = this.saveSession(updated);
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: this.getSession(sessionId) || updated };
  }

  public saveSessionFacultyDecision(
    sessionId: string,
    decision: SessionFacultyDecision
  ): StorageResult<VivaSession> {
    const session = this.getSession(sessionId);
    if (!session) {
      return { success: false, error: `Session not found: ${sessionId}` };
    }

    const updated = integrityPolicyService.applyFacultyDecision(session, decision);

    if (decision.decision === 'RESTART_REQUESTED' || decision.type === 'RESTART_REQUESTED') {
      updated.status = 'IN_PROGRESS';
      updated.currentPhase = 'WARMUP';
      updated.startTime = Date.now();
      updated.endTime = undefined;
      updated.enforcementStage = 'NORMAL';
      updated.recoveryDeadline = null;
      updated.terminationReason = undefined;
      updated.terminatedDevice = undefined;
    }

    const res = this.saveSession(updated);
    if (!res.success) {
      return { success: false, error: res.error };
    }
    return { success: true, data: this.getSession(sessionId) || updated };
  }

  public saveTurnFacultyOverride(
    sessionId: string,
    turnId: string,
    override: TurnFacultyOverride
  ): StorageResult<VivaSession> {
    const session = this.getSession(sessionId);
    if (!session) {
      return { success: false, error: `Session not found: ${sessionId}` };
    }

    const targetTurn = session.turns.find(t => t.id === turnId);
    if (!targetTurn) {
      return { success: false, error: `Turn not found: ${turnId}` };
    }

    try {
      const now = Date.now();
      const payload: TurnFacultyOverride = {
        ...override,
        originalTranscript: override.originalTranscript || targetTurn.answer?.text || '',
        originalScore: override.originalScore ?? (targetTurn.answer?.evaluation?.score || 0),
        timestamp: override.timestamp || now,
        evaluatorId: override.evaluatorId || 'faculty-evaluator',
      };

      this.db.prepare(`
        UPDATE turns SET
          faculty_override_json = ?
        WHERE id = ? AND session_id = ?
      `).run(JSON.stringify(payload), turnId, sessionId);

      targetTurn.facultyOverride = payload;

      // Preserve originalScore if not yet preserved
      if (!session.originalScore && session.score) {
        session.originalScore = JSON.parse(JSON.stringify(session.score));
      }

      // Recalculate score with faculty override
      const recalculated = scoringService.calculateFinalScore(session);
      if (recalculated) {
        session.score = recalculated;
        this.db.prepare(`
          UPDATE sessions SET
            score_json = ?,
            original_score_json = ?,
            updated_at = ?
          WHERE id = ?
        `).run(JSON.stringify(recalculated), session.originalScore ? JSON.stringify(session.originalScore) : null, now, sessionId);
      } else {
        this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
      }

      const refreshed = this.getSession(sessionId);
      return { success: true, data: refreshed || session };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error saving turn override';
      console.error('[ServerDB] Error in saveTurnFacultyOverride:', err);
      return { success: false, error: msg };
    }
  }

  public updateIntegrityReview(sessionId: string, eventId: string, review: FacultyReview): StorageResult {
    if (!sessionId || !eventId || !review || !review.decision) {
      return { success: false, error: 'Invalid review parameters' };
    }

    try {
      const existing = this.db.prepare('SELECT * FROM integrity_events WHERE id = ? AND session_id = ?').get(eventId, sessionId) as Record<string, unknown> | undefined;
      if (!existing) {
        return { success: false, error: `Integrity event not found: ${eventId}` };
      }

      const now = Date.now();
      const reviewPayload: FacultyReview = {
        decision: review.decision,
        reason: review.reason,
        timestamp: review.timestamp || now,
        reviewerId: review.reviewerId || 'faculty-reviewer'
      };

      this.db.prepare(`
        UPDATE integrity_events
        SET reviewed = 1,
            faculty_decision = ?,
            faculty_review_json = ?
        WHERE id = ? AND session_id = ?
      `).run(review.decision, JSON.stringify(reviewPayload), eventId, sessionId);

      this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error updating review';
      console.error('[ServerDB] Error in updateIntegrityReview:', err);
      return { success: false, error: msg };
    }
  }

  public deleteSession(id: string): StorageResult {
    try {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error deleting session';
      return { success: false, error: msg };
    }
  }

  public clearAllSessions(): StorageResult {
    try {
      this.db.exec('DELETE FROM sessions;');
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error clearing sessions';
      return { success: false, error: msg };
    }
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }
}

// Global server singleton
let globalServerDb: ServerDatabase | null = null;

export function getServerDatabase(customPath?: string): ServerDatabase {
  if (customPath) {
    return new ServerDatabase(customPath);
  }
  if (!globalServerDb) {
    globalServerDb = new ServerDatabase();
  }
  return globalServerDb;
}

export const db = getServerDatabase();
