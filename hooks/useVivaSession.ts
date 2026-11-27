import { useState, useEffect, useRef, useCallback } from 'react';
import {
  VivaPhase,
  VivaSession,
  TranscriptSegment,
  VivaTurn,
  IntegrityEvent,
  Question,
  DeviceType,
  DeviceFailureReason,
  DeviceAvailabilityEvent,
} from '../lib/types';
import { scoringService } from '../lib/services/scoringService';
import { vivaStorage } from '../lib/services/sessionStorage';
import { integrityPolicyService } from '../lib/services/integrityPolicyService';
import {
  calculatePhase,
  calculateRemainingMs,
  VIVA_DURATION_MS,
} from '../lib/services/phaseService';

export function useVivaSession(studentId: string) {
  const [session, setSession] = useState<VivaSession | null>(null);
  const [timeRemaining, setTimeRemaining] = useState(VIVA_DURATION_MS);
  const [isActive, setIsActive] = useState(false);
  const [isRestored, setIsRestored] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [recoveryCountdownSeconds, setRecoveryCountdownSeconds] = useState<number | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const recoveryTimerRef = useRef<NodeJS.Timeout | null>(null);
  const sessionRef = useRef<VivaSession | null>(session);
  const lastRecordedEventRef = useRef<{ device: DeviceType; status: string; reason: string; timestamp: number } | null>(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // Restore existing active session on mount before creating a new one
  useEffect(() => {
    let isMounted = true;

    vivaStorage.getActiveSession(studentId).then(existingActive => {
      if (!isMounted) return;
      if (existingActive) {
        // If session was already terminated, do not resume as active
        if (existingActive.status === 'TERMINATED' || existingActive.enforcementStage === 'TERMINATED') {
          setSession(existingActive);
          setTimeRemaining(0);
          setIsActive(false);
          setIsRestored(false);
          return;
        }

        // If recovery deadline expired while waiting, terminate immediately
        const now = Date.now();
        if (existingActive.recoveryDeadline && now >= existingActive.recoveryDeadline) {
          const dev = existingActive.terminatedDevice || 'camera';
          const reason = existingActive.terminationReason || `Continuous 20-second recovery window elapsed without ${dev} restoration.`;
          vivaStorage.terminateSession(existingActive.id, reason, dev).then(res => {
            if (res.success && res.data) {
              setSession(res.data);
            }
          });
          setSession({
            ...existingActive,
            status: 'TERMINATED',
            currentPhase: 'COMPLETE',
            terminationReason: reason,
            terminatedDevice: dev,
            recoveryDeadline: null,
            mandatoryReview: true,
            isInterrupted: true,
          });
          setTimeRemaining(0);
          setIsActive(false);
          setIsRestored(false);
          return;
        }

        const remaining = calculateRemainingMs(existingActive.startTime, Date.now());

        if (remaining > 0) {
          const authPhase = calculatePhase(existingActive.startTime, Date.now());
          const updatedActive: VivaSession = {
            ...existingActive,
            currentPhase: (authPhase === 'COMPLETE' ? 'SCORING' : authPhase) as VivaPhase,
            completedPhases: Array.from(new Set([...(existingActive.completedPhases || []), authPhase])),
          };
          setSession(updatedActive);
          setTimeRemaining(remaining);
          setIsActive(true);
          setIsRestored(true);
          if (existingActive.recoveryDeadline && now < existingActive.recoveryDeadline) {
            setRecoveryCountdownSeconds(Math.max(0, Math.ceil((existingActive.recoveryDeadline - now) / 1000)));
          }
        } else {
          // Expired session: auto-finalize and do NOT resume as active
          const score = scoringService.calculateFinalScore(existingActive);
          const finalized: VivaSession = {
            ...existingActive,
            endTime: existingActive.startTime + VIVA_DURATION_MS,
            currentPhase: 'COMPLETE',
            status: 'COMPLETED',
            isInterrupted: (existingActive.completedPhases || []).length < 6,
            score
          };
          vivaStorage.saveSession(finalized).catch(() => {});
          setSession(finalized);
          setTimeRemaining(0);
          setIsActive(false);
          setIsRestored(false);
        }
      }
    }).catch(err => {
      console.warn('[useVivaSession] Error checking active session on mount:', err);
    });

    return () => {
      isMounted = false;
    };
  }, [studentId]);

  const startSession = (cameraRequired = true) => {
    const now = Date.now();
    const newSession: VivaSession = {
      id: crypto.randomUUID(),
      studentId,
      startTime: now,
      status: 'IN_PROGRESS',
      currentPhase: 'WARMUP',
      transcript: [],
      turns: [],
      integrityEvents: [],
      completedPhases: ['WARMUP'],
      phaseHistory: [
        {
          phase: 'WARMUP',
          enteredAt: now,
          elapsedMs: 0,
          reason: 'Session initiated',
        }
      ],
      isInterrupted: false,
      cameraRequired,
    };
    setSession(newSession);
    setTimeRemaining(VIVA_DURATION_MS);
    setIsActive(true);
    setIsRestored(false);
    setStorageError(null);

    vivaStorage.saveSession(newSession).then(res => {
      if (!res.success && res.error) {
        setStorageError(res.error);
      }
    }).catch(err => {
      setStorageError(err instanceof Error ? err.message : 'Storage failed');
    });
  };

  const endSession = useCallback(() => {
    setIsActive(false);
    setSession((prev) => {
      if (!prev) return prev;
      if (prev.status === 'TERMINATED') return prev;
      if (prev.currentPhase === 'COMPLETE' && prev.endTime && prev.status === 'COMPLETED') return prev;
      const score = scoringService.calculateFinalScore(prev);
      const now = Date.now();
      const updatedPhases = Array.from(new Set([...(prev.completedPhases || []), 'SCORING' as VivaPhase, 'COMPLETE' as VivaPhase]));
      const isInterrupted = (prev.completedPhases || []).length < 5;
      const updatedSession: VivaSession = {
        ...prev,
        status: 'COMPLETED',
        endTime: prev.endTime || now,
        currentPhase: 'COMPLETE',
        completedPhases: updatedPhases,
        isInterrupted,
        mandatoryReview: prev.mandatoryReview || isInterrupted,
        phaseHistory: [
          ...(prev.phaseHistory || []),
          {
            phase: 'COMPLETE',
            enteredAt: now,
            elapsedMs: now - prev.startTime,
            reason: isInterrupted
              ? `Early completion (${(prev.completedPhases || []).length}/6 phases completed)`
              : 'Session normal completion',
          }
        ],
        score: score || undefined,
      };

      vivaStorage.saveSession(updatedSession).then(res => {
        if (!res.success && res.error) {
          setStorageError(res.error);
        }
      }).catch(err => {
        setStorageError(err instanceof Error ? err.message : 'Storage failed');
      });

      return updatedSession;
    });
  }, []);

  const setActiveQuestion = useCallback((question: Question) => {
    setSession(prev => {
      if (!prev) return prev;
      if (prev.status === 'COMPLETED' || prev.status === 'TERMINATED') return prev;
      if (prev.activeQuestion?.id === question.id && prev.activeQuestion.text === question.text) {
        return prev;
      }
      const updatedSession: VivaSession = {
        ...prev,
        activeQuestion: question
      };
      vivaStorage.saveSession(updatedSession).catch(err => {
        console.warn('[VivaSession] Error saving active question:', err);
      });
      return updatedSession;
    });
  }, []);

  const addTranscript = useCallback((speaker: 'AI' | 'STUDENT', text: string, turnId?: string) => {
    setSession(prev => {
      if (!prev) return prev;
      const trimmed = text.trim();
      if (!trimmed) return prev;

      // 1. If turnId is provided and we already have a segment for this turnId and speaker, update or deduplicate
      if (turnId) {
        const existingIdx = prev.transcript.findIndex(t => t.turnId === turnId && t.speaker === speaker);
        if (existingIdx !== -1) {
          const existing = prev.transcript[existingIdx];
          if (existing.text === trimmed) {
            return prev; // Identical segment already recorded for this turn
          }
          // Update in-place if text was refined
          const updatedTranscript = [...prev.transcript];
          updatedTranscript[existingIdx] = { ...existing, text: trimmed };
          const updatedSession: VivaSession = { ...prev, transcript: updatedTranscript };
          vivaStorage.saveSession(updatedSession).catch(err => {
            console.warn('[VivaSession] Error saving updated transcript segment:', err);
          });
          return updatedSession;
        }
      }

      // 2. Deduplicate consecutive identical segments from same speaker
      const last = prev.transcript[prev.transcript.length - 1];
      if (last && last.speaker === speaker && last.text.trim() === trimmed) {
        return prev;
      }

      // 3. For AI: if this exact question was already the last AI question asked without an intervening student response, don't duplicate
      if (speaker === 'AI') {
        const lastAiIdx = [...prev.transcript].reverse().findIndex(t => t.speaker === 'AI');
        if (lastAiIdx !== -1) {
          const actualIdx = prev.transcript.length - 1 - lastAiIdx;
          const lastAi = prev.transcript[actualIdx];
          // Check if any student segment occurred between that AI question and now
          const hasInterveningStudent = prev.transcript.slice(actualIdx + 1).some(t => t.speaker === 'STUDENT');
          if (lastAi.text.trim() === trimmed && !hasInterveningStudent) {
            return prev;
          }
        }
      }

      // 4. For STUDENT: if the student just submitted this exact text within 4 seconds without a new turn, prevent duplicate
      if (speaker === 'STUDENT') {
        const lastStudent = [...prev.transcript].reverse().find(t => t.speaker === 'STUDENT');
        if (lastStudent && lastStudent.text.trim() === trimmed && Date.now() - lastStudent.timestamp < 4000) {
          return prev;
        }
      }

      const newSegment: TranscriptSegment = {
        id: crypto.randomUUID(),
        speaker,
        text: trimmed,
        timestamp: Date.now(),
        turnId
      };
      const updatedSession: VivaSession = {
        ...prev,
        transcript: [...prev.transcript, newSegment]
      };

      vivaStorage.saveSession(updatedSession).catch(err => {
        console.warn('[VivaSession] Error saving transcript segment:', err);
      });

      return updatedSession;
    });
  }, []);

  const terminateSession = useCallback((reason: string, device?: DeviceType) => {
    setIsActive(false);
    setTimeRemaining(0);
    setRecoveryCountdownSeconds(null);
    setSession(prev => {
      if (!prev) return prev;
      if (prev.status === 'TERMINATED' || prev.status === 'COMPLETED') return prev;

      const score = prev.score || scoringService.calculateFinalScore(prev);
      const terminated: VivaSession = {
        ...prev,
        status: 'TERMINATED',
        currentPhase: 'COMPLETE',
        endTime: prev.endTime || Date.now(),
        terminationReason: reason,
        terminatedDevice: device,
        mandatoryReview: true,
        enforcementStage: 'TERMINATED',
        recoveryDeadline: null,
        isInterrupted: true,
        score,
      };

      vivaStorage.terminateSession(prev.id, reason, device).then(res => {
        if (res.success && res.data) {
          setSession(res.data);
        }
      }).catch(err => {
        console.warn('[VivaSession] Error calling terminateSession:', err);
      });

      return terminated;
    });
  }, []);

  const addTurn = useCallback((turn: VivaTurn) => {
    setSession(prev => {
      if (!prev) return prev;
      if (prev.status === 'TERMINATED' || prev.status === 'COMPLETED') return prev;

      const now = Date.now();
      if (prev.recoveryDeadline && now >= prev.recoveryDeadline) {
        terminateSession(
          'Continuous 20-second recovery window elapsed without required device restoration.',
          prev.terminatedDevice || 'camera'
        );
        return prev;
      }
      if (prev.recoveryDeadline && now < prev.recoveryDeadline) {
        return prev;
      }

      // Prevent duplicate turn recording if already present
      if (prev.turns.some(t => t.id === turn.id || (t.question.id === turn.question.id && t.answer?.text === turn.answer?.text))) {
        return prev;
      }
      const updatedSession: VivaSession = {
        ...prev,
        turns: [...prev.turns, turn]
      };

      vivaStorage.saveTurn(prev.id, turn).then(turnRes => {
        if (!turnRes.success) {
          if (turnRes.error?.toLowerCase().includes('terminated')) {
            terminateSession(
              'Continuous 20-second recovery window elapsed without required device restoration.',
              prev.terminatedDevice || 'camera'
            );
          }
          setStorageError(turnRes.error ?? null);
        } else {
          const latestSession = sessionRef.current ? { ...sessionRef.current, turns: sessionRef.current.turns.some(t => t.id === turn.id) ? sessionRef.current.turns : [...sessionRef.current.turns, turn] } : updatedSession;
          vivaStorage.saveSession(latestSession).then(res => {
            if (!res.success && res.error) {
              setStorageError(res.error);
            } else if (res.data?.status === 'TERMINATED') {
              setSession(res.data);
              setIsActive(false);
              setTimeRemaining(0);
              setRecoveryCountdownSeconds(null);
            }
          }).catch(err => {
            setStorageError(err instanceof Error ? err.message : 'Storage failed');
          });
        }
      }).catch(() => {
        const latestSession = sessionRef.current || updatedSession;
        vivaStorage.saveSession(latestSession).catch(() => {});
      });

      return updatedSession;
    });
  }, [terminateSession]);

  const addIntegrityEvent = useCallback((event: IntegrityEvent) => {
    setSession(prev => {
      if (!prev) return prev;
      if (prev.integrityEvents?.some(e => e.id === event.id)) {
        return prev;
      }
      const updatedEvents = [...(prev.integrityEvents || []), event];
      const policyRes = integrityPolicyService.evaluatePolicy({
        ...prev,
        integrityEvents: updatedEvents,
      });

      const updatedSession: VivaSession = {
        ...prev,
        integrityEvents: updatedEvents,
        incidentCount: policyRes.incidentCount,
        enforcementStage: policyRes.stage,
        mandatoryReview: prev.mandatoryReview || policyRes.mandatoryReview,
      };

      vivaStorage.saveIntegrityEvent(prev.id, event).then(res => {
        if (res.data && res.data.status === 'TERMINATED') {
          setSession(res.data);
          setIsActive(false);
          setTimeRemaining(0);
          setRecoveryCountdownSeconds(null);
        }
      }).catch(err => {
        console.warn('[VivaSession] Error saving integrity event:', err);
      });

      return updatedSession;
    });
  }, []);

  const recordDeviceEvent = useCallback((
    device: DeviceType,
    status: 'UNAVAILABLE' | 'RESTORED',
    reason: DeviceFailureReason,
    details?: string
  ) => {
    const current = sessionRef.current;
    if (!current) return;

    const now = Date.now();
    const last = lastRecordedEventRef.current;
    if (
      last &&
      last.device === device &&
      last.status === status &&
      last.reason === reason &&
      now - last.timestamp < 2000
    ) {
      // Suppress rapid identical duplicate device events on client
      return;
    }
    lastRecordedEventRef.current = { device, status, reason, timestamp: now };

    const evt: DeviceAvailabilityEvent = {
      id: `dev-${now}-${Math.random().toString(36).slice(2, 7)}`,
      device,
      status,
      reason,
      timestamp: now,
      details,
    };

    vivaStorage.saveDeviceEvent(current.id, evt).then(res => {
      if (res.success && res.data) {
        if (res.data.session) {
          const serverSess = res.data.session;
          if (serverSess.status === 'TERMINATED') {
            setSession(serverSess);
            setIsActive(false);
            setTimeRemaining(0);
            setRecoveryCountdownSeconds(null);
          } else {
            setSession(curr => {
              if (!curr) return serverSess;
              return {
                ...curr,
                recoveryDeadline: serverSess.recoveryDeadline,
                terminatedDevice: serverSess.terminatedDevice,
                deviceHistory: serverSess.deviceHistory,
              };
            });
          }
        } else if (res.data.recoveryDeadline !== undefined) {
          setSession(curr => curr ? { ...curr, recoveryDeadline: res.data?.recoveryDeadline } : null);
        }
      }
    }).catch(err => {
      console.warn('[VivaSession] Error recording device event:', err);
    });
  }, []);

  // Continuous recovery countdown timer (20s window)
  useEffect(() => {
    if (!session || !isActive || session.status === 'TERMINATED') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRecoveryCountdownSeconds(null);
      if (recoveryTimerRef.current) {
        clearInterval(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
      return;
    }

    if (session.recoveryDeadline && session.recoveryDeadline > 0) {
      const updateRecovery = () => {
        const cur = sessionRef.current;
        const now = Date.now();
        const deadline = cur?.recoveryDeadline || session.recoveryDeadline;
        if (!deadline || deadline <= 0) {
          setRecoveryCountdownSeconds(null);
          return;
        }
        const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
        setRecoveryCountdownSeconds(remaining);
        if (now >= deadline) {
          if (recoveryTimerRef.current) {
            clearInterval(recoveryTimerRef.current);
            recoveryTimerRef.current = null;
          }
          setTimeRemaining(0);
          setIsActive(false);
          setRecoveryCountdownSeconds(null);
          terminateSession(
            'Continuous 20-second recovery window elapsed without required device restoration.',
            cur?.terminatedDevice || session.terminatedDevice || 'camera'
          );
        }
      };

      updateRecovery();
      recoveryTimerRef.current = setInterval(updateRecovery, 250);

      const handleVisibilityOrFocus = () => {
        updateRecovery();
      };
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
      window.addEventListener('focus', handleVisibilityOrFocus);

      return () => {
        if (recoveryTimerRef.current) {
          clearInterval(recoveryTimerRef.current);
          recoveryTimerRef.current = null;
        }
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
        window.removeEventListener('focus', handleVisibilityOrFocus);
      };
    } else {
      setRecoveryCountdownSeconds(null);
      if (recoveryTimerRef.current) {
        clearInterval(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
    }
  }, [session?.recoveryDeadline, session?.status, session?.terminatedDevice, isActive, terminateSession]);

  // 15-minute timer driven by server-authoritative session.startTime + phaseService
  useEffect(() => {
    if (isActive && session && session.currentPhase !== 'COMPLETE' && session.status !== 'TERMINATED') {
      const syncPhaseAndTimer = () => {
        const cur = sessionRef.current;
        if (!cur || cur.status === 'TERMINATED' || cur.status === 'COMPLETED' || cur.currentPhase === 'COMPLETE') return;

        const now = Date.now();

        // Enforce recovery deadline if elapsed
        if (cur.recoveryDeadline && now >= cur.recoveryDeadline) {
          setTimeRemaining(0);
          setIsActive(false);
          setRecoveryCountdownSeconds(null);
          terminateSession(
            'Continuous 20-second recovery window elapsed without required device restoration.',
            cur.terminatedDevice || 'camera'
          );
          return;
        }

        const remaining = calculateRemainingMs(cur.startTime, now);
        setTimeRemaining(remaining);

        if (remaining <= 0) {
          endSession();
          return;
        }

        const authPhase = calculatePhase(cur.startTime, now);
        if (authPhase !== cur.currentPhase && authPhase !== 'COMPLETE') {
          setSession(prev => {
            if (!prev || prev.status === 'TERMINATED' || prev.status === 'COMPLETED') return prev;
            if (prev.currentPhase === authPhase) return prev;
            const updated: VivaSession = {
              ...prev,
              currentPhase: authPhase,
              completedPhases: Array.from(new Set([...(prev.completedPhases || []), authPhase])),
              phaseHistory: [
                ...(prev.phaseHistory || []),
                {
                  phase: authPhase,
                  enteredAt: now,
                  elapsedMs: now - prev.startTime,
                  reason: 'Elapsed time boundary reached',
                }
              ]
            };
            vivaStorage.saveSession(updated).catch(() => {});
            return updated;
          });
        }
      };

      syncPhaseAndTimer();
      timerRef.current = setInterval(syncPhaseAndTimer, 1000);

      const handleVisibilityOrFocus = () => {
        syncPhaseAndTimer();
      };

      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
      window.addEventListener('focus', handleVisibilityOrFocus);

      return () => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
        window.removeEventListener('focus', handleVisibilityOrFocus);
      };
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  }, [isActive, session?.id, session?.startTime, session?.currentPhase, session?.status, endSession, terminateSession]);

  const formatTime = (ms: number) => {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  return {
    session,
    startSession,
    endSession,
    terminateSession,
    recordDeviceEvent,
    recoveryCountdownSeconds,
    timeRemaining,
    formattedTime: formatTime(timeRemaining),
    isActive,
    isRestored,
    isTerminated: session?.status === 'TERMINATED',
    setActiveQuestion,
    addTranscript,
    addTurn,
    addIntegrityEvent,
    storageError,
  };
}
