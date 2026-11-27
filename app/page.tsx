"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { useVivaSession } from "../hooks/useVivaSession";
import { questionBank, warmupQuestion } from "../lib/data/questionBank";
import { interviewerService } from "../lib/services/interviewerService";
import { integrityService } from "../lib/services/integrityService";
import { faceDetectionService, FaceDetectionResult } from "../lib/services/faceDetectionService";
import { integrityPolicyService } from "../lib/services/integrityPolicyService";
import { calculatePhase, isPastAnswerCutoff } from "../lib/services/phaseService";
import { Question, VivaTurn, DeviceType, DeviceFailureReason, VivaSession } from "../lib/types";
import { vivaStorage } from "../lib/services/sessionStorage";

export default function Home() {
  const [studentId, setStudentId] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("viva_student_id") || "student-123";
    }
    return "student-123";
  });
  const {
    session,
    startSession,
    endSession,
    terminateSession,
    recordDeviceEvent,
    recoveryCountdownSeconds,
    timeRemaining,
    formattedTime,
    isActive,
    isRestored,
    isTerminated,
    setActiveQuestion,
    addTranscript,
    addTurn,
    addIntegrityEvent,
    storageError,
  } = useVivaSession(studentId);
  const [micState, setMicState] = useState<'READY' | 'AI_SPEAKING' | 'LISTENING' | 'PROCESSING'>('READY');
  const [interimTranscript, setInterimTranscript] = useState("");
  const [finalTranscriptAcc, setFinalTranscriptAcc] = useState("");
  const [editableAnswer, setEditableAnswer] = useState("");
  const [recognitionLang, setRecognitionLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [speechSupported, setSpeechSupported] = useState(true);
  const [speechSynthesisSupported, setSpeechSynthesisSupported] = useState(true);
  const [error, setError] = useState("");
  const [faceWarning, setFaceWarning] = useState("");
  const [currentQuestionObj, setCurrentQuestionObj] = useState<Question | null>(null);
  const [currentQuestion, setCurrentQuestion] = useState("Welcome to your viva examination. Please confirm your identity, take a breath, and tell me about a technical project you built.");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [recognition, setRecognition] = useState<any>(null);

  // Silence countdown & More-time state (Part D)
  const [silenceCountdown, setSilenceCountdown] = useState<number | null>(null); // null = inactive, 5..0
  const [moreTimeGranted, setMoreTimeGranted] = useState(false);
  const moreTimeGrantedRef = useRef(false); // mirror for stable closure access in recognition.onend
  const silenceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const silenceCountdownRef = useRef<number | null>(null);
  const moreTimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoListenAttemptedForRef = useRef<string | null>(null); // tracks question id to prevent duplicate auto-starts
  const isManuallyEditedRef = useRef(false); // preserves manual text edits from being overwritten by speech chunks


  // Integrity & Camera state
  const [cameraOptIn, setCameraOptIn] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [isCameraLive, setIsCameraLive] = useState(false);
  const [isCameraStarting, setIsCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [focusWarning, setFocusWarning] = useState("");
  const [isModelSupported, setIsModelSupported] = useState(false);
  const [modelLoadState, setModelLoadState] = useState<'IDLE' | 'LOADING' | 'READY' | 'FAILED'>('IDLE');
  const [integrityNoticeAccepted, setIntegrityNoticeAccepted] = useState(false);
  const [showCameraDisableConfirm, setShowCameraDisableConfirm] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const isCameraDownRef = useRef(false);
  const isMicDownRef = useRef(false);
  const cameraOptInRef = useRef(cameraOptIn);
  const isActiveRef = useRef(isActive);
  const cameraMuteTimerRef = useRef<NodeJS.Timeout | null>(null);

  const finalTranscriptRef = useRef("");
  const interimTranscriptRef = useRef("");
  const editableAnswerRef = useRef("");
  const isSubmittingRef = useRef(false);
  const intentionalStopRef = useRef(false);
  const micStateRef = useRef<'READY' | 'AI_SPEAKING' | 'LISTENING' | 'PROCESSING'>('READY');
  const sessionRef = useRef(session);
  const currentQuestionObjRef = useRef(currentQuestionObj);
  const activeQuestionIdRef = useRef<string | null>(null);
  const recognitionQuestionIdRef = useRef<string | null>(null);
  const lastHandledQuestionIdRef = useRef<string | null>(null);
  const currentDraftQuestionIdRef = useRef<string | null>(null);
  const recognitionRestartTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastSpokenQuestionIdRef = useRef<string | null>(null);
  const questionAtStartOfAnswerRef = useRef<Question | null>(null);

  const resetAnswerDraftForQuestion = useCallback((questionId: string | null) => {
    currentDraftQuestionIdRef.current = questionId;
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    editableAnswerRef.current = '';
    isManuallyEditedRef.current = false;
    setFinalTranscriptAcc('');
    setInterimTranscript('');
    setEditableAnswer('');
  }, []);

  useEffect(() => {
    sessionRef.current = session;
    currentQuestionObjRef.current = currentQuestionObj;
    activeQuestionIdRef.current = currentQuestionObj?.id || null;
    moreTimeGrantedRef.current = moreTimeGranted;
    cameraOptInRef.current = cameraOptIn;
    isActiveRef.current = isActive;
  }, [session, currentQuestionObj, moreTimeGranted, cameraOptIn, isActive]);

  // Restore active question when an existing active session survives browser refresh
  useEffect(() => {
    if (session && isActive && session.currentPhase !== 'COMPLETE') {
      if (!currentQuestionObj) {
        if (session.activeQuestion) {
          setCurrentQuestionObj(session.activeQuestion);
          const text = session.activeQuestion.feedback
            ? `${session.activeQuestion.feedback} ${session.activeQuestion.text}`
            : session.activeQuestion.text;
          setCurrentQuestion(text);
        } else if (session.turns.length === 0) {
          const startQ = warmupQuestion;
          setCurrentQuestionObj(startQ);
          setCurrentQuestion(startQ.text);
          setActiveQuestion(startQ);
        } else {
          const lastTurn = session.turns[session.turns.length - 1];
          interviewerService.generateNextQuestion(
            session.currentPhase,
            session.turns,
            questionBank,
            lastTurn
          ).then(nextQ => {
            if (nextQ) {
              setCurrentQuestionObj(nextQ);
              const qText = nextQ.feedback ? `${nextQ.feedback} ${nextQ.text}` : nextQ.text;
              setCurrentQuestion(qText);
              setActiveQuestion(nextQ);
            }
          }).catch(err => {
            console.warn('[VIVA] Error recovering active question on restore:', err);
          });
        }
      }
      setIntegrityNoticeAccepted(true);
    }
  }, [session?.id, session?.activeQuestion, isActive, session?.currentPhase, setActiveQuestion]);

  useEffect(() => {
    if (session?.cameraRequired !== undefined) {
      setCameraOptIn(Boolean(session.cameraRequired));
      cameraOptInRef.current = Boolean(session.cameraRequired);
    }
  }, [session?.cameraRequired]);

  const setMicStateWrap = (state: 'READY' | 'AI_SPEAKING' | 'LISTENING' | 'PROCESSING') => {
    setMicState(state);
    micStateRef.current = state;
  };

  /** Clear any active silence countdown timer without submitting */
  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearInterval(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    silenceCountdownRef.current = null;
    setSilenceCountdown(null);
  }, []);

  /** Start the 5-second silence countdown. On expiry, submit the accumulated answer once. */
  const startSilenceCountdown = useCallback((submitFn: () => void) => {
    // If device recovery is active, suppress silence countdown completely
    if (sessionRef.current?.recoveryDeadline && sessionRef.current.recoveryDeadline > 0) {
      clearSilenceTimer();
      return;
    }
    clearSilenceTimer();
    silenceCountdownRef.current = 5;
    setSilenceCountdown(5);
    silenceTimerRef.current = setInterval(() => {
      // Re-verify recovery deadline each tick
      if (sessionRef.current?.recoveryDeadline && sessionRef.current.recoveryDeadline > 0) {
        clearSilenceTimer();
        return;
      }
      const next = (silenceCountdownRef.current ?? 0) - 1;
      silenceCountdownRef.current = next;
      setSilenceCountdown(next);
      if (next <= 0) {
        clearSilenceTimer();
        submitFn();
      }
    }, 1000);
  }, [clearSilenceTimer]);

  /** "Wait / More time" — cancel the countdown and extend by 30 seconds of silence tolerance */
  const grantMoreTime = useCallback(() => {
    clearSilenceTimer();
    moreTimeGrantedRef.current = true;
    setMoreTimeGranted(true);
    // After 30 seconds of extended time, reset moreTimeGranted flag so countdown
    // resumes normally on the next silence period.
    if (moreTimeTimerRef.current) clearTimeout(moreTimeTimerRef.current);
    moreTimeTimerRef.current = setTimeout(() => {
      moreTimeGrantedRef.current = false;
      setMoreTimeGranted(false);
    }, 30000);
  }, [clearSilenceTimer]);

  // When device recovery deadline is active, safely pause question progression and speech
  useEffect(() => {
    if (session?.recoveryDeadline && session.recoveryDeadline > 0) {
      clearSilenceTimer();
      if (typeof window !== "undefined" && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (recognition && micStateRef.current === 'LISTENING') {
        intentionalStopRef.current = true;
        try { recognition.abort(); } catch (e) { console.warn(e); }
        setMicStateWrap('READY');
      }
    }
  }, [session?.recoveryDeadline, clearSilenceTimer, recognition]);



  // Start & stop integrity monitoring with session lifecycle
  useEffect(() => {
    if (session?.id && isActive && session.currentPhase !== 'COMPLETE') {
      integrityService.startMonitoring(session.id, (event) => {
        addIntegrityEvent(event);
      });
    } else {
      integrityService.stopMonitoring();
    }

    return () => {
      integrityService.stopMonitoring();
    };
  }, [session?.id, isActive, session?.currentPhase, addIntegrityEvent]);

  // Attempt to load MediaPipe model asynchronously on mount
  useEffect(() => {
    // Sync initial supported state (may be false until MediaPipe loads)
    setIsModelSupported(faceDetectionService.isModelSupported());
    setModelLoadState('LOADING');
    faceDetectionService.loadMediaPipeModel().then((success) => {
      setIsModelSupported(faceDetectionService.isModelSupported());
      setModelLoadState(success ? 'READY' : 'FAILED');
    }).catch(() => {
      setModelLoadState('FAILED');
    });
  }, []);

  const [detectorTelemetry, setDetectorTelemetry] = useState<FaceDetectionResult | null>(null);

  // Subscribe to student-facing focus / tab-switch warnings
  useEffect(() => {
    const unbind = integrityService.onFocusWarningChange((active, msg) => {
      setFocusWarning(active ? msg : "");
    });
    return () => unbind();
  }, []);

  // Subscribe to face detection telemetry for dev status HUD
  useEffect(() => {
    const unbind = faceDetectionService.onDetectionResult((res) => {
      setDetectorTelemetry(res);
    });
    return () => unbind();
  }, []);

  const handleCameraUnavailable = useCallback((reason: DeviceFailureReason, details?: string) => {
    const isCameraMonitored = Boolean(sessionRef.current?.cameraRequired || cameraOptInRef.current);
    if (!isCameraMonitored || !isActiveRef.current) return;
    setIsCameraLive(false);
    setCameraActive(false);
    setCameraError(details || 'Camera connection lost.');
    if (!isCameraDownRef.current || !sessionRef.current?.recoveryDeadline) {
      isCameraDownRef.current = true;
      console.log(`[CAMERA_DIAGNOSTIC] ${new Date().toISOString()} - Camera UNAVAILABLE: ${reason} (${details || 'no details'}), Phase: ${sessionRef.current?.currentPhase}`);
      recordDeviceEvent('camera', 'UNAVAILABLE', reason, details);
    }
  }, [recordDeviceEvent]);

  const handleCameraRestored = useCallback(() => {
    setCameraError(null);
    setIsCameraLive(true);
    setCameraActive(true);
    if (cameraMuteTimerRef.current) {
      clearTimeout(cameraMuteTimerRef.current);
      cameraMuteTimerRef.current = null;
    }
    if (isCameraDownRef.current || (sessionRef.current?.recoveryDeadline && sessionRef.current.recoveryDeadline > 0)) {
      isCameraDownRef.current = false;
      console.log(`[CAMERA_DIAGNOSTIC] ${new Date().toISOString()} - Camera RESTORED. Phase: ${sessionRef.current?.currentPhase}`);
      recordDeviceEvent('camera', 'RESTORED', 'RECOVERED');
    }
  }, [recordDeviceEvent]);

  const handleMicrophoneUnavailable = useCallback((reason: DeviceFailureReason, details?: string) => {
    if (!isActive) return;
    setMicError(details || 'Microphone is currently unavailable.');
    if (!isMicDownRef.current) {
      isMicDownRef.current = true;
      recordDeviceEvent('microphone', 'UNAVAILABLE', reason, details);
    }
  }, [isActive, recordDeviceEvent]);

  const handleMicrophoneRestored = useCallback(() => {
    setMicError(null);
    if (isMicDownRef.current) {
      isMicDownRef.current = false;
      recordDeviceEvent('microphone', 'RESTORED', 'RECOVERED');
    }
  }, [recordDeviceEvent]);

  const setupAudioTrackMonitoring = useCallback((stream: MediaStream) => {
    const tracks = stream.getAudioTracks();
    tracks.forEach((track) => {
      track.onended = () => {
        console.warn('[MIC] Microphone hardware disconnected');
        handleMicrophoneUnavailable('HARDWARE_DISCONNECTED', 'Microphone hardware disconnected');
      };
      track.onmute = () => {
        console.warn('[MIC] Microphone track muted');
        handleMicrophoneUnavailable('TRACK_MUTED', 'Microphone muted by system');
      };
      track.onunmute = () => {
        console.log('[MIC] Microphone track unmuted');
        handleMicrophoneRestored();
      };
    });
  }, [handleMicrophoneUnavailable, handleMicrophoneRestored]);

  const enableMicrophone = useCallback(async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone API is not supported in this browser environment.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      setupAudioTrackMonitoring(stream);
      handleMicrophoneRestored();
      return true;
    } catch (err) {
      console.warn('[MIC] Error acquiring microphone:', err);
      handleMicrophoneUnavailable('PERMISSION_DENIED', 'Microphone permission denied or device inaccessible');
      return false;
    }
  }, [setupAudioTrackMonitoring, handleMicrophoneRestored, handleMicrophoneUnavailable]);

  // Stop camera tracks, clear video srcObject, and stop detector cleanly
  const disableCamera = useCallback((studentInitiated = false) => {
    if (cameraMuteTimerRef.current) {
      clearTimeout(cameraMuteTimerRef.current);
      cameraMuteTimerRef.current = null;
    }
    console.log(`[CAMERA_DIAGNOSTIC] ${new Date().toISOString()} - disableCamera invoked (studentInitiated=${studentInitiated}), Phase: ${sessionRef.current?.currentPhase}`);
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        track.onended = null;
        track.onmute = null;
        track.onunmute = null;
        track.stop();
      });
      mediaStreamRef.current = null;
    }
    faceDetectionService.stop();
    setFaceWarning("");
    setDetectorTelemetry(null);
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // ignore
      }
      videoRef.current.srcObject = null;
    }
    setIsCameraLive(false);
    setCameraActive(false);

    // If camera is required/monitored in an active session, camera disablement triggers 20s recovery deadline
    const isCameraMonitored = Boolean(sessionRef.current?.cameraRequired || cameraOptInRef.current);
    if (isCameraMonitored && isActiveRef.current && sessionRef.current?.currentPhase !== 'COMPLETE' && sessionRef.current?.status !== 'TERMINATED') {
      const reason: DeviceFailureReason = studentInitiated ? 'TRACK_DISABLED' : 'HARDWARE_DISCONNECTED';
      const details = studentInitiated ? 'Camera disabled by student' : 'Camera connection lost: stream ended or hardware disconnected';
      handleCameraUnavailable(reason, details);
    }
  }, [handleCameraUnavailable]);

  // Acquire or reacquire camera stream, bind to video, and start detector
  const enableCamera = async () => {
    setCameraError(null);
    setIsCameraStarting(true);
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("Camera API is not supported in this browser environment.");
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280, min: 640 }, height: { ideal: 720, min: 480 }, facingMode: 'user' },
        });
      } catch (constraintErr: unknown) {
        console.warn("[CAMERA] Ideal constraints failed, falling back to { video: true }:", constraintErr);
        stream = await navigator.mediaDevices.getUserMedia({ video: true });
      }
      mediaStreamRef.current = stream;

      const videoTracks = stream.getVideoTracks();
      if (!videoTracks || videoTracks.length === 0) {
        throw new Error("No video tracks found in camera stream.");
      }

      // Handle stream disconnection / track end / mute
      videoTracks.forEach((track) => {
        track.onended = () => {
          console.warn("[CAMERA] Video track disconnected");
          disableCamera(false);
          handleCameraUnavailable('HARDWARE_DISCONNECTED', 'Camera connection lost: hardware disconnected or turned off');
        };
        track.onmute = () => {
          console.warn("[CAMERA] Video track muted");
          setIsCameraLive(false);
          // Transient mute: do not assume permanent camera loss immediately.
          // Wait 3 seconds to see if it un-mutes before starting 20-second termination countdown.
          if (cameraMuteTimerRef.current) clearTimeout(cameraMuteTimerRef.current);
          cameraMuteTimerRef.current = setTimeout(() => {
            if (track.muted || track.readyState !== 'live') {
              handleCameraUnavailable('TRACK_MUTED', 'Camera connection lost: video track muted by system');
            }
          }, 3000);
        };
        track.onunmute = () => {
          console.log("[CAMERA] Video track unmuted");
          if (cameraMuteTimerRef.current) {
            clearTimeout(cameraMuteTimerRef.current);
            cameraMuteTimerRef.current = null;
          }
          if (videoRef.current) {
            if (videoRef.current.paused) {
              videoRef.current.play().catch(() => {});
            }
            if (videoRef.current.readyState >= 2) {
              setIsCameraLive(true);
              handleCameraRestored();
            }
          }
        };
      });

      // Attach to video element and verify frames and playback
      let video = videoRef.current;
      if (!video) {
        for (let i = 0; i < 10 && !videoRef.current; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        video = videoRef.current;
      }
      if (!video) {
        throw new Error("Video player element is not mounted.");
      }

      video.srcObject = stream;

      await new Promise<void>((resolve, reject) => {
        let isDone = false;
        const cleanupListeners = () => {
          video.removeEventListener('playing', checkReady);
          video.removeEventListener('canplay', checkReady);
          video.removeEventListener('loadeddata', checkReady);
          video.removeEventListener('timeupdate', checkReady);
          video.removeEventListener('error', onError);
        };

        const checkReady = () => {
          if (!isDone && (video.readyState >= 2 || (!video.paused && !video.ended))) {
            isDone = true;
            cleanupListeners();
            resolve();
          }
        };

        const onError = () => {
          if (!isDone) {
            isDone = true;
            cleanupListeners();
            reject(new Error("Video playback failed."));
          }
        };

        video.addEventListener('playing', checkReady);
        video.addEventListener('canplay', checkReady);
        video.addEventListener('loadeddata', checkReady);
        video.addEventListener('timeupdate', checkReady);
        video.addEventListener('error', onError);

        video.play().then(() => {
          if (video.readyState >= 2 && !video.paused) {
            if (!isDone) {
              isDone = true;
              cleanupListeners();
              resolve();
            }
          }
        }).catch((err) => {
          if (!isDone) {
            isDone = true;
            cleanupListeners();
            reject(err);
          }
        });

        // Fail-safe timeout (4 seconds)
        setTimeout(() => {
          if (!isDone) {
            isDone = true;
            cleanupListeners();
            if (video.readyState >= 2 && !video.paused) {
              resolve();
            } else if (!video.paused && !video.ended && mediaStreamRef.current?.active) {
              resolve();
            } else {
              reject(new Error("Camera stream is not rendering frames."));
            }
          }
        }, 4000);
      });

      setIsCameraLive(true);
      setCameraActive(true);
      setCameraOptIn(true);
      cameraOptInRef.current = true;
      if (sessionRef.current && !sessionRef.current.cameraRequired) {
        const updated: VivaSession = { ...sessionRef.current, cameraRequired: true };
        vivaStorage.saveSession(updated).catch(() => {});
      }
      handleCameraRestored();
    } catch (err: unknown) {
      console.warn("[CAMERA] Error acquiring camera:", err);
      disableCamera(false);
      let msg = "Could not access camera. Viva continuing in audio-only mode.";
      let failureReason: DeviceFailureReason = 'INITIALIZATION_ERROR';
      if (err && typeof err === 'object' && 'name' in err) {
        const errName = (err as { name: string }).name;
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          msg = "Camera permission was denied. Viva continuing in audio-only mode.";
          failureReason = 'PERMISSION_DENIED';
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          msg = "No camera hardware detected. Viva continuing in audio-only mode.";
          failureReason = 'HARDWARE_DISCONNECTED';
        } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
          msg = "Camera is currently in use by another application. Viva continuing in audio-only mode.";
          failureReason = 'DEVICE_UNAVAILABLE';
        } else if (errName === 'OverconstrainedError') {
          msg = "Camera does not support requested settings. Viva continuing in audio-only mode.";
          failureReason = 'DEVICE_UNAVAILABLE';
        }
      } else if (err instanceof Error) {
        msg = `${err.message} Viva continuing in audio-only mode.`;
      }
      setCameraError(msg);
      handleCameraUnavailable(failureReason, msg);
    } finally {
      setIsCameraStarting(false);
    }
  };

  const toggleCamera = () => {
    if (cameraActive || isCameraLive) {
      if (isActive && session && session.currentPhase !== 'COMPLETE' && session.status !== 'TERMINATED') {
        // Active viva session: require explicit student confirmation before turning off camera
        setShowCameraDisableConfirm(true);
      } else {
        // Inactive / setup phase: direct toggle without academic policy warning
        disableCamera(false);
      }
    } else {
      enableCamera();
    }
  };

  const handleConfirmDisableCamera = () => {
    setShowCameraDisableConfirm(false);
    disableCamera(true); // Confirmed explicit student action
  };

  const handleCancelDisableCamera = () => {
    setShowCameraDisableConfirm(false);
  };

  // Periodic device health check effect
  useEffect(() => {
    if (!isActive || !session || session.currentPhase === 'COMPLETE' || session.status === 'TERMINATED') return;

    const interval = setInterval(() => {
      // 1. Microphone health check
      if (audioStreamRef.current) {
        const audioTracks = audioStreamRef.current.getAudioTracks();
        const healthyTrack = audioTracks.find(t => t.readyState === 'live' && t.enabled);
        if (!healthyTrack && audioTracks.length > 0) {
          const disabled = audioTracks.some(t => !t.enabled);
          handleMicrophoneUnavailable(
            disabled ? 'TRACK_DISABLED' : 'HARDWARE_DISCONNECTED',
            disabled ? 'Microphone track disabled by system or hardware' : 'Microphone connection lost: hardware disconnected'
          );
        } else if (healthyTrack && isMicDownRef.current) {
          handleMicrophoneRestored();
        }
      }

      // 2. Camera health check (if monitored)
      const isCameraMonitored = Boolean(session?.cameraRequired ?? cameraOptIn);
      if (isCameraMonitored) {
        if (mediaStreamRef.current) {
          const videoTracks = mediaStreamRef.current.getVideoTracks();
          const healthyTrack = videoTracks.find(t => t.readyState === 'live' && t.enabled);
          const video = videoRef.current;
          const isRendering = video && !video.paused && !video.ended && video.readyState >= 2;

          if (!healthyTrack || videoTracks.length === 0) {
            const disabled = videoTracks.some(t => !t.enabled);
            handleCameraUnavailable(
              disabled ? 'TRACK_DISABLED' : 'HARDWARE_DISCONNECTED',
              disabled ? 'Camera track disabled by system or hardware' : 'Camera connection lost: hardware disconnected or turned off'
            );
          } else if (!isRendering) {
            handleCameraUnavailable('DEVICE_UNAVAILABLE', 'Camera video feed is paused or not rendering frames');
          } else if (healthyTrack && isRendering && isCameraDownRef.current) {
            handleCameraRestored();
          }
        } else {
          // Camera is required/monitored, but mediaStream is completely absent
          handleCameraUnavailable('HARDWARE_DISCONNECTED', 'Camera stream is offline or disconnected');
        }
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isActive, session?.id, session?.currentPhase, session?.status, session?.cameraRequired, cameraOptIn, handleMicrophoneUnavailable, handleMicrophoneRestored, handleCameraUnavailable, handleCameraRestored]);

  // Automatically start camera after session becomes active if student opted in
  useEffect(() => {
    if (isActive && cameraOptIn && !cameraActive && !isCameraLive && !cameraError && !isCameraStarting && !(session?.recoveryDeadline && session.recoveryDeadline > 0)) {
      enableCamera();
    }
  }, [isActive, cameraOptIn, cameraActive, isCameraLive, cameraError, isCameraStarting, session?.recoveryDeadline]);

  // Keep live indicator in sync with actual video element playback state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handlePlay = () => {
      if (video.readyState >= 2 && mediaStreamRef.current) {
        const hasLiveTrack = mediaStreamRef.current.getVideoTracks().some(t => t.readyState === 'live' && t.enabled);
        if (hasLiveTrack) {
          setIsCameraLive(true);
          handleCameraRestored();
        }
      }
    };
    const handlePause = () => {
      setIsCameraLive(false);
      const isCameraMonitored = Boolean(sessionRef.current?.cameraRequired || cameraOptInRef.current);
      if (isCameraMonitored && isActiveRef.current && sessionRef.current?.currentPhase !== 'COMPLETE' && sessionRef.current?.status !== 'TERMINATED') {
        handleCameraUnavailable('DEVICE_UNAVAILABLE', 'Local camera feed is paused or unavailable.');
      }
    };
    const handleEnded = () => {
      disableCamera(false);
      handleCameraUnavailable('HARDWARE_DISCONNECTED', 'Camera connection lost: stream playback ended');
    };

    video.addEventListener('play', handlePlay);
    video.addEventListener('playing', handlePlay);
    video.addEventListener('canplay', handlePlay);
    video.addEventListener('timeupdate', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);

    return () => {
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('playing', handlePlay);
      video.removeEventListener('canplay', handlePlay);
      video.removeEventListener('timeupdate', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
    };
  }, [disableCamera, handleCameraUnavailable, handleCameraRestored]);

  // Face presence and face-count monitoring lifecycle
  useEffect(() => {
    if (cameraActive && isCameraLive && videoRef.current && session?.id && isActive && session.currentPhase !== 'COMPLETE') {
      faceDetectionService.start(videoRef.current);
      const unbindWarning = faceDetectionService.onWarningChange((active, msg) => {
        setFaceWarning(active ? msg : "");
      });
      const unbindAbsence = faceDetectionService.onAbsenceEvent((durationMs) => {
        integrityService.emitEvent('FACE_NOT_DETECTED', Date.now(), durationMs);
      });
      const unbindMultiple = faceDetectionService.onMultipleFacesEvent((durationMs, count) => {
        integrityService.emitEvent('MULTIPLE_FACES_DETECTED', Date.now(), durationMs, undefined, `Detected ${count} faces simultaneously for ${(durationMs/1000).toFixed(1)}s.`);
      });

      return () => {
        unbindWarning();
        unbindAbsence();
        unbindMultiple();
        faceDetectionService.stop();
        setFaceWarning("");
      };
    } else {
      faceDetectionService.stop();
      setFaceWarning("");
    }
  }, [cameraActive, isCameraLive, session?.id, isActive, session?.currentPhase]);

  // Clean up streams on complete or termination
  useEffect(() => {
    if ((session?.currentPhase as string) === 'COMPLETE' || session?.status === 'TERMINATED') {
      disableCamera(false);
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((track) => track.stop());
        audioStreamRef.current = null;
      }
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          // ignore
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      clearSilenceTimer();
      setMicStateWrap('READY');
    }
  }, [session?.currentPhase, session?.status, disableCamera, recognition, clearSilenceTimer, setMicStateWrap]);

  // Clean up streams exclusively on component unmount
  useEffect(() => {
    return () => {
      disableCamera(false);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startViva = async () => {
    try {
      setError("");

      if (!integrityNoticeAccepted) {
        setError("Please review and acknowledge the Academic Integrity Monitoring disclosure before starting.");
        return;
      }

      // Request microphone (required for voice viva)
      const micOk = await enableMicrophone();
      if (!micOk) {
        setError("Microphone permission was denied or the microphone could not be accessed.");
        return;
      }

      // Start session; camera will initialize automatically once video element mounts
      startSession(cameraOptIn);
      // Wait to add first transcript until session is established
      setTimeout(() => {
         const startQ = warmupQuestion;
         setCurrentQuestionObj(startQ);
         setCurrentQuestion(startQ.text);
         setActiveQuestion(startQ);
         currentQuestionObjRef.current = startQ;
         questionAtStartOfAnswerRef.current = startQ;
         lastHandledQuestionIdRef.current = startQ.id;
         activeQuestionIdRef.current = startQ.id;
         resetAnswerDraftForQuestion(startQ.id);
         addTranscript('AI', startQ.text);
      }, 100);
    } catch (err) {
      console.error(err);
      setError(
        "Microphone permission was denied or the microphone could not be accessed."
      );
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRecognition) {
        const sr = new SpeechRecognition();
        sr.continuous = true; // continuous recognition so natural pauses do not terminate listening prematurely
        sr.interimResults = true;
        sr.lang = recognitionLang;
        setRecognition(sr);
      } else {
        setSpeechSupported(false);
      }
      setSpeechSynthesisSupported('speechSynthesis' in window);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (recognition) {
      recognition.lang = recognitionLang;
    }
  }, [recognition, recognitionLang]);

  useEffect(() => {
    if (!currentQuestionObj || !session) return;
    if (session.currentPhase === 'COMPLETE') return;

    if (lastSpokenQuestionIdRef.current === currentQuestionObj.id) {
      return;
    }

    if (typeof window === "undefined" || !('speechSynthesis' in window)) {
      console.log("[SPEECH-OUT] Voice unavailable");
      lastSpokenQuestionIdRef.current = currentQuestionObj.id;
      return;
    }

    lastSpokenQuestionIdRef.current = currentQuestionObj.id;
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(currentQuestion);
    utterance.rate = 1.0;

    // Attempt natural english voice
    const voices = window.speechSynthesis.getVoices();
    const englishVoice = voices.find(v => v.lang.startsWith('en') && v.name.toLowerCase().includes('natural')) || voices.find(v => v.lang.startsWith('en'));
    if (englishVoice) {
      utterance.voice = englishVoice;
    }

    let safetyTimer: NodeJS.Timeout | null = null;
    const clearSafety = () => {
      if (safetyTimer) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
    };

    utterance.onstart = () => {
      console.log("[SPEECH-OUT] Speaking question:", currentQuestion);
      setMicStateWrap('AI_SPEAKING');

      if (recognition) {
        intentionalStopRef.current = false;
        recognitionQuestionIdRef.current = null;
        try { recognition.abort(); } catch (e) { console.warn(e); }
      }

      // Safety timeout: prevent AI_SPEAKING from hanging if TTS fails to fire onend
      clearSafety();
      safetyTimer = setTimeout(() => {
        if (micStateRef.current === 'AI_SPEAKING' && sessionRef.current?.currentPhase !== 'COMPLETE') {
          console.log("[SPEECH-OUT] Safety timeout expired; attempting auto-listen fallback");
          const qId = currentQuestionObjRef.current?.id;
          if (
            qId &&
            autoListenAttemptedForRef.current !== qId
          ) {
            autoListenAttemptedForRef.current = qId;
            setMicStateWrap('LISTENING');
            questionAtStartOfAnswerRef.current = currentQuestionObjRef.current;
            recognitionQuestionIdRef.current = qId;
            intentionalStopRef.current = false;
            try {
              recognition?.start();
            } catch {
              setMicStateWrap('READY');
            }
          } else {
            setMicStateWrap('READY');
          }
        }
      }, Math.max(6000, currentQuestion.length * 120));
    };

    utterance.onend = () => {
      console.log("[SPEECH-OUT] Finished question:", currentQuestion);
      clearSafety();
      if (sessionRef.current?.currentPhase !== 'COMPLETE') {
        // Auto-start recognition exactly once per question after AI finishes speaking
        const qId = currentQuestionObjRef.current?.id;
        if (
          qId &&
          autoListenAttemptedForRef.current !== qId &&
          micStateRef.current !== 'LISTENING' &&
          micStateRef.current !== 'PROCESSING'
        ) {
          autoListenAttemptedForRef.current = qId;
          setMicStateWrap('LISTENING');
          questionAtStartOfAnswerRef.current = currentQuestionObjRef.current;
          recognitionQuestionIdRef.current = qId;
          intentionalStopRef.current = false;
          try {
            recognition?.start();
          } catch (e) {
            console.warn('[SPEECH] Auto-start failed after TTS end:', e);
            setMicStateWrap('READY');
            setError('Could not auto-start microphone. Click the microphone button or type your answer.');
          }
        } else {
          setMicStateWrap('READY');
        }
      }
    };

    utterance.onerror = (e) => {
      console.log("[SPEECH-OUT] Speech error or cancelled:", e);
      clearSafety();
      if (sessionRef.current?.currentPhase !== 'COMPLETE') {
        // Still try auto-start even if TTS had an error (e.g., cancelled utterance on refresh)
        const qId = currentQuestionObjRef.current?.id;
        if (
          qId &&
          autoListenAttemptedForRef.current !== qId &&
          micStateRef.current !== 'LISTENING' &&
          micStateRef.current !== 'PROCESSING'
        ) {
          autoListenAttemptedForRef.current = qId;
          setMicStateWrap('LISTENING');
          questionAtStartOfAnswerRef.current = currentQuestionObjRef.current;
          recognitionQuestionIdRef.current = qId;
          intentionalStopRef.current = false;
          try {
            recognition?.start();
          } catch (ex) {
            console.warn('[SPEECH] Auto-start fallback failed:', ex);
            setMicStateWrap('READY');
          }
        } else {
          setMicStateWrap('READY');
        }
      }
    };


    window.speechSynthesis.speak(utterance);

    return () => {
      clearSafety();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentQuestionObj, currentQuestion]);

  // Clear stale warnings, countdown, and reset answer draft whenever a genuinely new active question starts
  useEffect(() => {
    if (currentQuestionObj?.id) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError("");
      clearSilenceTimer();
      setMoreTimeGranted(false);
      if (moreTimeTimerRef.current) { clearTimeout(moreTimeTimerRef.current); moreTimeTimerRef.current = null; }

      // When a genuinely new question becomes active, clear answer draft for the new turn
      if (lastHandledQuestionIdRef.current !== currentQuestionObj.id) {
        lastHandledQuestionIdRef.current = currentQuestionObj.id;
        activeQuestionIdRef.current = currentQuestionObj.id;
        questionAtStartOfAnswerRef.current = currentQuestionObj;
        resetAnswerDraftForQuestion(currentQuestionObj.id);
      }
    }
  }, [currentQuestionObj, clearSilenceTimer, resetAnswerDraftForQuestion]);


  const submitAnswer = async () => {
    const currentSession = sessionRef.current;
    const currentQObj = questionAtStartOfAnswerRef.current || currentQuestionObjRef.current;

    if (!currentSession || isSubmittingRef.current || currentSession.status === 'TERMINATED' || currentSession.status === 'COMPLETED' || (currentSession?.currentPhase as string) === 'COMPLETE' || (currentSession.recoveryDeadline && currentSession.recoveryDeadline > 0)) {
      if (currentSession?.recoveryDeadline && currentSession.recoveryDeadline > 0) {
        if (Date.now() >= currentSession.recoveryDeadline) {
          terminateSession(
            'Continuous 20-second recovery window elapsed without required device restoration.',
            currentSession.terminatedDevice || 'camera'
          );
        }
        console.warn("[VIVA] submitAnswer suppressed: device recovery is currently pending");
      }
      return;
    }

    const now = Date.now();
    const authoritativePhase = calculatePhase(currentSession.startTime, now);
    if (authoritativePhase === 'COMPLETE' || authoritativePhase === 'SCORING' || isPastAnswerCutoff(currentSession.startTime, now)) {
      console.log("[VIVA] Reached SCORING phase or answer cutoff. Finalizing session.");
      endSession();
      return;
    }

    isSubmittingRef.current = true;

    // Immediately unbind recognition from this turn and abort in-flight audio to prevent late callbacks
    recognitionQuestionIdRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch (e) {
        console.warn("[SPEECH] recognition.abort() error on submit:", e);
      }
    }

    // Clear intentional stop and silence countdown so recognition.onend / silence timer cannot re-trigger submit
    intentionalStopRef.current = false;
    clearSilenceTimer();
    setMoreTimeGranted(false);
    if (moreTimeTimerRef.current) { clearTimeout(moreTimeTimerRef.current); moreTimeTimerRef.current = null; }
    if (recognitionRestartTimeoutRef.current) {
      clearTimeout(recognitionRestartTimeoutRef.current);
      recognitionRestartTimeoutRef.current = null;
    }
    setMicStateWrap('PROCESSING');

    // Flush any pending interim speech so the end of an answer is never lost
    if (interimTranscriptRef.current.trim()) {
      const pending = interimTranscriptRef.current.trim();
      if (!finalTranscriptRef.current.endsWith(pending)) {
        finalTranscriptRef.current = (finalTranscriptRef.current + ' ' + pending).trim();
      }
      interimTranscriptRef.current = '';
      setInterimTranscript('');
      setFinalTranscriptAcc(finalTranscriptRef.current);
    }

    // Prioritize manual edits/typing in editableAnswer if student edited it, otherwise accumulated speech
    let rawAnswer = (editableAnswerRef.current.trim() || finalTranscriptRef.current).trim();

    // Stale accumulation protection: Strip prior turn answer prefix if inadvertently prepended
    if (currentSession?.turns?.length) {
      const lastTurn = currentSession.turns[currentSession.turns.length - 1];
      const prevAnswerText = lastTurn?.answer?.text?.trim();
      if (prevAnswerText && prevAnswerText.length > 5 && rawAnswer.startsWith(prevAnswerText) && rawAnswer.length > prevAnswerText.length) {
        console.warn("[VIVA] Prior turn answer prefix detected in current answer. Removing stale prefix.");
        const stripped = rawAnswer.slice(prevAnswerText.length).trim();
        if (stripped) {
          rawAnswer = stripped;
        }
      }
    }

    const completeTranscript = rawAnswer;

    // Prevent duplicate submission for identical question and answer
    if (currentQObj && currentSession) {
      const lastTurn = currentSession.turns[currentSession.turns.length - 1];
      if (lastTurn && lastTurn.question.id === currentQObj.id && lastTurn.answer?.text === completeTranscript) {
        console.warn("[VIVA] Duplicate submission detected for current question turn. Ignoring.");
        setMicStateWrap('READY');
        isSubmittingRef.current = false;
        return;
      }
    }

    // Flush and reset transcript buffers immediately so retries/async events do not reuse this text
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    editableAnswerRef.current = '';
    isManuallyEditedRef.current = false;
    questionAtStartOfAnswerRef.current = null;
    setFinalTranscriptAcc('');
    setInterimTranscript('');
    setEditableAnswer('');

    const isSkip = interviewerService.isSkipResponse(completeTranscript);
    if (completeTranscript.length < 3 || (!isSkip && completeTranscript.length < 4)) {
      setError("No answer detected. Please click the microphone and speak your answer, or type it below before submitting.");
      setMicStateWrap('READY');
      isSubmittingRef.current = false;
      return;
    }

    setError("");

    try {
      if (currentQObj && currentSession) {
        const turnId = crypto.randomUUID();
        const evaluation = interviewerService.evaluateAnswer(completeTranscript, currentQObj, turnId);
        const turnQuestion: Question = JSON.parse(JSON.stringify(currentQObj));

        const currentTurn: VivaTurn = {
          id: turnId,
          question: turnQuestion,
          answer: {
            text: completeTranscript,
            evaluation
          },
          timestamp: now,
          phase: authoritativePhase,
          elapsedMs: currentSession.startTime ? (now - currentSession.startTime) : 0,
          isFollowUp: Boolean(currentQObj.isFollowUp),
          depthSelectionReason: currentQObj.depthSelectionReason,
        };

        addTranscript('STUDENT', completeTranscript, currentTurn.id);
        const updatedTurns = [...currentSession.turns, currentTurn];
        addTurn(currentTurn);

        console.log("[VIVA] Evaluated question ID:", turnQuestion.id);
        console.log("[VIVA] Evaluated question text:", turnQuestion.text);
        console.log("[VIVA] Final transcript:", completeTranscript);
        console.log("[VIVA] Evaluation disposition:", evaluation.disposition);
        console.log("[VIVA] Evaluation level:", evaluation.level);

        const nextNow = Date.now();
        const nextPhase = calculatePhase(currentSession.startTime, nextNow);
        if (nextPhase === 'SCORING' || nextPhase === 'COMPLETE' || isPastAnswerCutoff(currentSession.startTime, nextNow)) {
          console.log("[VIVA] Reached 14:30 SCORING cutoff after evaluation. Finalizing viva session.");
          endSession();
          return;
        }

        const nextQ = await interviewerService.generateNextQuestion(
          nextPhase,
          updatedTurns,
          questionBank,
          currentTurn
        );

        if (nextQ) {
          console.log("[VIVA] Next question ID:", nextQ.id);
          let aiSpeech = nextQ.text;
          if (nextQ.feedback) {
            aiSpeech = nextQ.feedback + " " + nextQ.text;
          }
          addTranscript('AI', aiSpeech);
          // Update both state and refs synchronously to prevent any evaluation race condition
          setCurrentQuestionObj(nextQ);
          setCurrentQuestion(aiSpeech);
          setActiveQuestion(nextQ);
          currentQuestionObjRef.current = nextQ;
          questionAtStartOfAnswerRef.current = nextQ;
          lastHandledQuestionIdRef.current = nextQ.id;
          activeQuestionIdRef.current = nextQ.id;
          resetAnswerDraftForQuestion(nextQ.id);
        } else {
          console.log("[VIVA] Next question ID: NULL");
          endSession();
        }
      } else {
        addTranscript('STUDENT', completeTranscript);
      }
    } catch (err: unknown) {
      console.error("[VIVA] Submission/evaluation error:", err);
      const errMsg = err instanceof Error ? err.message : 'Unknown evaluation error';
      setError(`Evaluation issue: ${errMsg}. Please try submitting again.`);
    } finally {
      // Clean up transcript buffers and ensure lock & processing state are safely reset
      if (currentDraftQuestionIdRef.current !== currentQuestionObjRef.current?.id) {
        resetAnswerDraftForQuestion(currentQuestionObjRef.current?.id || null);
      }
      isSubmittingRef.current = false;

      if (sessionRef.current?.currentPhase !== 'COMPLETE') {
        setMicStateWrap('READY');
      }
    }
  };

  const submitAnswerRef = useRef(submitAnswer);
  useEffect(() => {
    submitAnswerRef.current = submitAnswer;
  }, [submitAnswer]);

  const stopListeningAndSubmit = () => {
    if (isSubmittingRef.current || (sessionRef.current?.currentPhase as string) === 'COMPLETE') return;

    intentionalStopRef.current = true;
    clearSilenceTimer();
    setMoreTimeGranted(false);
    if (moreTimeTimerRef.current) { clearTimeout(moreTimeTimerRef.current); moreTimeTimerRef.current = null; }
    if (recognitionRestartTimeoutRef.current) {
      clearTimeout(recognitionRestartTimeoutRef.current);
      recognitionRestartTimeoutRef.current = null;
    }

    // Flush any pending interim speech before submitting so the end of an answer is never lost
    if (interimTranscriptRef.current.trim()) {
      const pending = interimTranscriptRef.current.trim();
      if (!finalTranscriptRef.current.endsWith(pending)) {
        finalTranscriptRef.current = (finalTranscriptRef.current + ' ' + pending).trim();
        setFinalTranscriptAcc(finalTranscriptRef.current);
        if (!isManuallyEditedRef.current) {
          editableAnswerRef.current = finalTranscriptRef.current;
          setEditableAnswer(finalTranscriptRef.current);
        }
      }
      interimTranscriptRef.current = '';
      setInterimTranscript('');
    }

    // Disarm recognition immediately to prevent in-flight audio from emitting stale chunks
    recognitionQuestionIdRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch (e) {
        console.warn("Error calling recognition.abort():", e);
      }
    }

    // Immediately invoke submission logic with accumulated speech
    submitAnswerRef.current();
  };

  const cancelListening = () => {
    intentionalStopRef.current = false;
    clearSilenceTimer();
    setMoreTimeGranted(false);
    if (moreTimeTimerRef.current) { clearTimeout(moreTimeTimerRef.current); moreTimeTimerRef.current = null; }
    if (recognitionRestartTimeoutRef.current) {
      clearTimeout(recognitionRestartTimeoutRef.current);
      recognitionRestartTimeoutRef.current = null;
    }
    recognitionQuestionIdRef.current = null;
    if (recognition) {
      try {
        recognition.abort();
      } catch (e) {
        console.warn(e);
      }
    }
    resetAnswerDraftForQuestion(currentQuestionObjRef.current?.id || null);
    questionAtStartOfAnswerRef.current = null;
    setError("");
    setMicStateWrap('READY');
  };


  useEffect(() => {
    if (!recognition) return;

    recognition.onstart = () => {
      console.log("[SPEECH] recognition started");
      if (micStateRef.current !== 'LISTENING') {
        setMicStateWrap('LISTENING');
      }
      if (!questionAtStartOfAnswerRef.current) {
        questionAtStartOfAnswerRef.current = currentQuestionObjRef.current;
      }
      if (!recognitionQuestionIdRef.current) {
        recognitionQuestionIdRef.current = currentQuestionObjRef.current?.id || null;
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      // Discard callbacks immediately if submitting or in a non-answering state
      if (isSubmittingRef.current || micStateRef.current === 'PROCESSING' || micStateRef.current === 'AI_SPEAKING') {
        return;
      }

      const activeQId = currentQuestionObjRef.current?.id;
      // Stale callback guard: discard any speech events that do not belong to the current active question
      if (!activeQId || recognitionQuestionIdRef.current !== activeQId) {
        return;
      }

      let currentInterim = '';
      let currentFinal = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          currentFinal += event.results[i][0].transcript;
        } else {
          currentInterim += event.results[i][0].transcript;
        }
      }
      // Any speech activity resets the silence countdown
      if (currentFinal || currentInterim) {
        clearSilenceTimer();
        setMoreTimeGranted(false);
        if (moreTimeTimerRef.current) { clearTimeout(moreTimeTimerRef.current); moreTimeTimerRef.current = null; }
      }
      if (currentFinal) {
        const trimmedFinal = currentFinal.trim();
        // Prevent duplicate appending if speech recognition re-emits identical segment
        if (trimmedFinal && !finalTranscriptRef.current.endsWith(trimmedFinal)) {
          finalTranscriptRef.current = (finalTranscriptRef.current + ' ' + trimmedFinal).trim();
          setFinalTranscriptAcc(finalTranscriptRef.current);
          if (!isManuallyEditedRef.current) {
            editableAnswerRef.current = finalTranscriptRef.current;
            setEditableAnswer(finalTranscriptRef.current);
          }
        }
      }
      interimTranscriptRef.current = currentInterim;
      setInterimTranscript(currentInterim);
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onerror = (event: any) => {
      if (event.error === 'no-speech') {
        console.log("[SPEECH] no-speech event detected");
      } else if (event.error === 'aborted') {
        console.log("[SPEECH] recognition aborted");
      } else {
        console.error("Speech recognition error", event.error);
        setError(`Microphone notice: ${event.error}. You can speak or type your answer before submitting.`);
        setMicStateWrap('READY');
      }
    };

    recognition.onend = () => {
      console.log("[SPEECH] recognition ended");

      // Discard callbacks if submitting or not on the active question
      if (isSubmittingRef.current || micStateRef.current === 'PROCESSING' || micStateRef.current === 'AI_SPEAKING') {
        return;
      }

      const activeQId = currentQuestionObjRef.current?.id;
      if (!activeQId || recognitionQuestionIdRef.current !== activeQId) {
        return;
      }

      // Flush any pending interim speech so the end of an answer is never lost
      if (interimTranscriptRef.current.trim()) {
        const pending = interimTranscriptRef.current.trim();
        if (!finalTranscriptRef.current.endsWith(pending)) {
          finalTranscriptRef.current = (finalTranscriptRef.current + ' ' + pending).trim();
          setFinalTranscriptAcc(finalTranscriptRef.current);
          if (!isManuallyEditedRef.current) {
            setEditableAnswer(finalTranscriptRef.current);
            editableAnswerRef.current = finalTranscriptRef.current;
          }
        }
        interimTranscriptRef.current = '';
        setInterimTranscript('');
      }

      if (intentionalStopRef.current) {
        intentionalStopRef.current = false;
        clearSilenceTimer();
        if (!isSubmittingRef.current) {
          submitAnswerRef.current();
        }
        return;
      }

      // Natural silence ending from browser recognition ending.
      // If still in LISTENING mode: restart recognition to capture more speech,
      // AND start the 5-second silence countdown.
      if (micStateRef.current === 'LISTENING' && sessionRef.current?.currentPhase !== 'COMPLETE') {
        // Restart recognition to continue capturing speech
        if (!recognitionRestartTimeoutRef.current) {
          recognitionRestartTimeoutRef.current = setTimeout(() => {
            recognitionRestartTimeoutRef.current = null;
            if (micStateRef.current === 'LISTENING' && sessionRef.current?.currentPhase !== 'COMPLETE' && !isSubmittingRef.current) {
              try {
                console.log("[SPEECH] auto-restarting recognition after pause");
                recognitionQuestionIdRef.current = currentQuestionObjRef.current?.id || null;
                recognition.start();
              } catch (e: unknown) {
                console.warn("Failed to auto-restart recognition", e);
                setMicStateWrap('READY');
                clearSilenceTimer();
                setError("Microphone paused after silence. Click the microphone or Submit Answer when ready.");
              }
            }
          }, 150);
        }

        // Start 5-second silence countdown (unless More Time is granted)
        if (!moreTimeGrantedRef.current) {
          // Closure captures submitAnswerRef for guaranteed latest version
          startSilenceCountdown(() => {
            if (micStateRef.current === 'LISTENING' && !isSubmittingRef.current) {
              // Flush interim before submitting
              if (interimTranscriptRef.current.trim()) {
                const p = interimTranscriptRef.current.trim();
                if (!finalTranscriptRef.current.endsWith(p)) {
                  finalTranscriptRef.current = (finalTranscriptRef.current + ' ' + p).trim();
                  if (!isManuallyEditedRef.current) {
                    editableAnswerRef.current = finalTranscriptRef.current;
                  }
                }
                interimTranscriptRef.current = '';
                setInterimTranscript('');
              }
              // Only submit if there is actually something to submit
              const answer = (editableAnswerRef.current.trim() || finalTranscriptRef.current).trim();
              if (answer.length >= 3) {
                intentionalStopRef.current = true;
                if (recognitionRestartTimeoutRef.current) {
                  clearTimeout(recognitionRestartTimeoutRef.current);
                  recognitionRestartTimeoutRef.current = null;
                }
                recognitionQuestionIdRef.current = null;
                try { recognition.abort(); } catch (e) { console.warn(e); }
                submitAnswerRef.current();
              } else {
                // No meaningful answer — keep waiting, do not auto-submit empty
                setError('No speech captured yet. Please speak your answer or type it below.');
              }
            }
          });
        }
      }
    };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognition]);

  useEffect(() => {
    if ((session?.currentPhase as string) === 'COMPLETE') {
      if (typeof window !== "undefined" && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      clearSilenceTimer();
      if (moreTimeTimerRef.current) { clearTimeout(moreTimeTimerRef.current); moreTimeTimerRef.current = null; }
      setMoreTimeGranted(false);
      if (micState === 'LISTENING' && recognition) {
        intentionalStopRef.current = true;
        if (recognitionRestartTimeoutRef.current) {
          clearTimeout(recognitionRestartTimeoutRef.current);
          recognitionRestartTimeoutRef.current = null;
        }
        recognitionQuestionIdRef.current = null;
        try { recognition.abort(); } catch (e) { console.warn(e); }
        setMicStateWrap('READY');

      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.currentPhase, micState, recognition]);

  const toggleListening = () => {
    if (!recognition || (session?.currentPhase as string) === 'COMPLETE' || micState === 'AI_SPEAKING' || micState === 'PROCESSING' || (sessionRef.current?.recoveryDeadline && sessionRef.current.recoveryDeadline > 0)) return;

    if (micStateRef.current === 'LISTENING') {
      stopListeningAndSubmit();
    } else if (micStateRef.current === 'READY') {
      intentionalStopRef.current = false;
      setError("");
      const qId = currentQuestionObjRef.current?.id || null;
      recognitionQuestionIdRef.current = qId;
      questionAtStartOfAnswerRef.current = currentQuestionObjRef.current;
      setMicStateWrap('LISTENING');
      try {
        recognition.start();
      } catch (e) {
        console.error("Error starting recognition:", e);
        setMicStateWrap('READY');
        setError("Could not access microphone. Please check browser permissions.");
      }
    }
  };

  const isTerminatedSession = isTerminated || session?.status === 'TERMINATED';
  const isComplete = (session?.currentPhase as string) === 'COMPLETE' && !isTerminatedSession;
  const started = isActive && session && !isComplete && !isTerminatedSession;
  const policyEval = session ? integrityPolicyService.evaluatePolicy(session) : null;

  return (
    <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-8">
      <div className="w-full max-w-4xl text-center">
        {isTerminatedSession && session ? (
          <div className="flex flex-col gap-6 text-left rounded-2xl border border-rose-900/60 bg-slate-900 p-8 shadow-2xl">
            <div className="flex items-center justify-between border-b border-rose-900/40 pb-4">
              <div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-950/80 border border-rose-800 text-rose-300 uppercase tracking-wide">
                  🛑 Terminated — Policy Enforcement
                </span>
                <h2 className="text-3xl font-bold text-white mt-2">Viva Session Terminated</h2>
                <p className="text-sm text-rose-300/80 mt-1">
                  This viva session was halted early under the academic integrity & device availability enforcement policy.
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-500 font-mono">SESSION ID</p>
                <p className="text-xs text-slate-400 font-mono">{session.id}</p>
              </div>
            </div>

            {/* Termination Telemetry Reason */}
            <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-800/60 space-y-2 text-xs">
              <div className="flex justify-between items-center font-semibold text-rose-200">
                <span>Reason: {session.terminationReason || 'Required device remained unavailable for 20 continuous seconds'}</span>
                {session.terminatedDevice && (
                  <span className="uppercase text-[11px] bg-rose-900/80 px-2 py-0.5 rounded border border-rose-700">
                    Device: {session.terminatedDevice}
                  </span>
                )}
              </div>
              <p className="text-slate-300">
                All submitted turns ({session.turns.length}), speech transcripts ({session.transcript?.length || 0} segments), and integrity telemetry have been preserved securely on the server.
              </p>
            </div>

            {/* Preserved Academic Rubric Scores */}
            {session.score && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                  Preserved Technical Rubric Marks (Earned Prior to Interruption)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400 block">Total Score</span>
                    <span className="text-2xl font-bold text-blue-400">{session.score.totalScore} / 100</span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400 block">Conceptual Understanding</span>
                    <span className="text-xl font-bold text-emerald-400">{session.score.conceptualUnderstanding.score} / 5</span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400 block">Depth & Reasoning</span>
                    <span className="text-xl font-bold text-emerald-400">{session.score.depthAndReasoning.score} / 5</span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400 block">Problem Solving</span>
                    <span className="text-xl font-bold text-emerald-400">{session.score.problemSolving.score} / 5</span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400 block">Practical Knowledge</span>
                    <span className="text-xl font-bold text-emerald-400">{session.score.practicalKnowledge.score} / 5</span>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <span className="text-xs text-slate-400 block">Communication</span>
                    <span className="text-xl font-bold text-emerald-400">{session.score.communication.score} / 5</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 italic">
                  Note: In compliance with institutional policy, technical scores are evaluated strictly on completed responses and are never silently deducted due to telemetry signals.
                </p>
              </div>
            )}

            {/* Appeal & Restart Notice */}
            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
              <h4 className="font-semibold text-slate-200">Faculty Review & Technical Appeal</h4>
              <p className="text-slate-400 leading-relaxed">
                If this interruption occurred due to hardware failure, operating system crash, or driver malfunction, you may request an institutional review. Authorized faculty can inspect the device availability history and grant a session restart.
              </p>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-slate-800">
              <button
                onClick={() => {
                  localStorage.removeItem("viva_active_session");
                  window.location.reload();
                }}
                className="rounded-xl bg-slate-800 px-6 py-3 font-semibold text-slate-200 transition hover:bg-slate-700 cursor-pointer text-sm"
              >
                Return to Home
              </button>
              <a
                href="/faculty"
                className="rounded-xl bg-blue-600 px-6 py-3 font-semibold text-white transition hover:bg-blue-500 text-sm"
              >
                Faculty Audit Portal ↗
              </a>
            </div>
          </div>
        ) : isComplete && session ? (
          session.score ? (
          <div className="flex flex-col gap-8 text-left rounded-2xl border border-slate-800 bg-slate-900 p-8">
            {(() => {
              const isMandatoryReview = session.mandatoryReview || policyEval?.mandatoryReview || session.enforcementStage === 'FLAGGED_FOR_REVIEW';
              const distinctIncidents = policyEval?.incidentCount || session.incidentCount || 0;
              return (
                <>
                  <div className="text-center space-y-2">
                    <h2 className="text-4xl font-bold text-center">
                      {isMandatoryReview && !session.facultyDecision
                        ? "Viva Complete — Pending Mandatory Review"
                        : "Viva Complete"}
                    </h2>
                    <p className="text-xs text-slate-400 font-mono">SESSION ID: {session.id}</p>
                  </div>

                  {/* Mandatory Faculty Review Notice */}
                  {isMandatoryReview && !session.facultyDecision && (
                    <div className="p-4 rounded-xl bg-amber-950/60 border border-amber-600/80 text-amber-200 text-xs space-y-2">
                      <div className="flex items-center justify-between font-bold text-amber-300">
                        <span className="flex items-center gap-2 text-sm">
                          <span>⚠️</span>
                          <span>Provisional Score — Pending Mandatory Faculty Review</span>
                        </span>
                        <span className="uppercase text-[10px] bg-amber-900/90 px-2 py-0.5 rounded border border-amber-700 font-mono">
                          {session.enforcementStage?.replace(/_/g, ' ') || 'FLAGGED FOR REVIEW'}
                        </span>
                      </div>
                      <p className="text-amber-200/90 leading-relaxed">
                        This viva session recorded {distinctIncidents} academic integrity or session monitoring incident(s) across monitored categories.
                        In accordance with institutional policy, this score of <strong>{session.score.totalScore}/100</strong> is provisional and subject to authoritative faculty authorization. Technical marks are evaluated strictly on completed answers and are never automatically deducted without documented faculty authorization.
                      </p>
                    </div>
                  )}

                  {/* Authoritative Faculty Decision Banner */}
                  {session.facultyDecision && (
                    <div className="p-4 rounded-xl bg-blue-950/50 border border-blue-700 text-blue-200 text-xs space-y-1">
                      <div className="flex items-center justify-between font-bold text-blue-300">
                        <span>⚖️ Authoritative Faculty Decision Recorded</span>
                        <span className="uppercase text-[10px] bg-blue-900 px-2 py-0.5 rounded border border-blue-700 font-mono">
                          {(session.facultyDecision.decision || session.facultyDecision.type || 'NO_PENALTY').replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-slate-300">Justification: &ldquo;{session.facultyDecision.justification || session.facultyDecision.reason}&rdquo;</p>
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-4 my-2">
                     <div className="text-center">
                        <p className="text-6xl font-bold text-blue-400">{session.score.totalScore}</p>
                        <p className="text-sm text-slate-500 mt-2">
                          {isMandatoryReview && !session.facultyDecision ? 'OUT OF 100 (PROVISIONAL)' : 'OUT OF 100'}
                        </p>
                        {isMandatoryReview && !session.facultyDecision && (
                          <span className="inline-block mt-2 px-3 py-1 rounded-full text-xs font-semibold bg-amber-950 border border-amber-700 text-amber-300">
                            Awaiting Faculty Authorization
                          </span>
                        )}
                     </div>
                  </div>
                </>
              );
            })()}

            <div className="grid grid-cols-2 gap-6">
               <div className="bg-slate-950 p-6 rounded-xl border border-slate-800">
                  <h3 className="font-semibold mb-2">Conceptual Understanding</h3>
                  <div className="flex items-end gap-2 mb-4">
                    <span className="text-3xl font-bold text-emerald-400">{session.score.conceptualUnderstanding.score}</span>
                    <span className="text-slate-500">/ 5</span>
                  </div>
                  {session.score.conceptualUnderstanding.evidence.map((ev, i) => (
                    <p key={i} className="text-sm text-slate-400 border-l-2 border-slate-700 pl-3">{ev.reason}</p>
                  ))}
               </div>

               <div className="bg-slate-950 p-6 rounded-xl border border-slate-800">
                  <h3 className="font-semibold mb-2">Depth & Reasoning</h3>
                  <div className="flex items-end gap-2 mb-4">
                    <span className="text-3xl font-bold text-emerald-400">{session.score.depthAndReasoning.score}</span>
                    <span className="text-slate-500">/ 5</span>
                  </div>
                  {session.score.depthAndReasoning.evidence.map((ev, i) => (
                    <p key={i} className="text-sm text-slate-400 border-l-2 border-slate-700 pl-3">{ev.reason}</p>
                  ))}
               </div>

               <div className="bg-slate-950 p-6 rounded-xl border border-slate-800">
                  <h3 className="font-semibold mb-2">Problem Solving</h3>
                  <div className="flex items-end gap-2 mb-4">
                    <span className="text-3xl font-bold text-emerald-400">{session.score.problemSolving.score}</span>
                    <span className="text-slate-500">/ 5</span>
                  </div>
                  {session.score.problemSolving.evidence.map((ev, i) => (
                    <p key={i} className="text-sm text-slate-400 border-l-2 border-slate-700 pl-3">{ev.reason}</p>
                  ))}
               </div>

               <div className="bg-slate-950 p-6 rounded-xl border border-slate-800">
                  <h3 className="font-semibold mb-2">Practical/Project Knowledge</h3>
                  <div className="flex items-end gap-2 mb-4">
                    <span className="text-3xl font-bold text-emerald-400">{session.score.practicalKnowledge.score}</span>
                    <span className="text-slate-500">/ 5</span>
                  </div>
                  {session.score.practicalKnowledge.evidence.map((ev, i) => (
                    <p key={i} className="text-sm text-slate-400 border-l-2 border-slate-700 pl-3">{ev.reason}</p>
                  ))}
               </div>

               <div className="bg-slate-950 p-6 rounded-xl border border-slate-800">
                  <h3 className="font-semibold mb-2">Communication</h3>
                  <div className="flex items-end gap-2 mb-4">
                    <span className="text-3xl font-bold text-emerald-400">{session.score.communication.score}</span>
                    <span className="text-slate-500">/ 5</span>
                  </div>
                  {session.score.communication.evidence.map((ev, i) => (
                    <p key={i} className="text-sm text-slate-400 border-l-2 border-slate-700 pl-3">{ev.reason}</p>
                  ))}
               </div>
            </div>

            <div className="mt-8 pt-8 border-t border-slate-800 flex justify-between text-slate-400">
               <div>Total Questions: <span className="font-semibold text-slate-200">{session.turns.length}</span></div>
               <div>Duration: <span className="font-semibold text-slate-200">{Math.max(1, Math.round(((session.endTime || session.startTime) - session.startTime) / 60000))} minutes</span></div>
            </div>

            <div className="mt-6 flex items-center justify-center gap-4">
              <button
                onClick={() => window.location.reload()}
                className="rounded-xl bg-slate-800 px-6 py-3 font-semibold transition hover:bg-slate-700 cursor-pointer"
              >
                Return Home
              </button>
              <a
                href="/faculty"
                className="rounded-xl bg-blue-600 px-6 py-3 font-semibold transition hover:bg-blue-500 text-center"
              >
                View in Faculty Review ↗
              </a>
            </div>
          </div>
          ) : (
            <div className="flex flex-col gap-6 text-center rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
              <h2 className="text-3xl font-bold text-white">Viva Completed</h2>
              <p className="text-xs text-slate-400 font-mono">SESSION ID: {session.id}</p>
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-300">
                This examination session has concluded. No evaluated answers were recorded.
              </div>
              <div className="flex items-center justify-center gap-4 pt-4 border-t border-slate-800">
                <button
                  onClick={() => {
                    localStorage.removeItem("viva_active_session");
                    window.location.reload();
                  }}
                  className="rounded-xl bg-slate-800 px-6 py-3 font-semibold text-slate-200 transition hover:bg-slate-700 cursor-pointer text-sm"
                >
                  Return to Home
                </button>
                <a
                  href="/faculty"
                  className="rounded-xl bg-blue-600 px-6 py-3 font-semibold text-white transition hover:bg-blue-500 text-sm"
                >
                  Faculty Audit Portal ↗
                </a>
              </div>
            </div>
          )
        ) : !started ? (
          <>
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-4 py-2 text-sm text-slate-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              AI Technical Viva
            </div>

            <h1 className="mt-8 text-6xl font-bold">
              Viva<span className="text-blue-400">AI</span>
            </h1>

            <p className="mx-auto mt-6 max-w-xl text-lg text-slate-400">
              Adaptive AI technical viva with voice interaction and
              evidence-based evaluation.
            </p>

            {/* Student Roll / ID Input */}
            <div className="mx-auto mt-6 max-w-xl text-left rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5">
                Student Roll Number / Candidate ID
              </label>
              <input
                type="text"
                value={studentId}
                onChange={(e) => {
                  const val = e.target.value.trim() || 'student-123';
                  setStudentId(val);
                  if (typeof window !== 'undefined') localStorage.setItem('viva_student_id', val);
                }}
                placeholder="e.g. 21CS042 or student-123"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Identifies your session in centralized multi-student audits and faculty reviews.
              </p>
            </div>

            {/* Academic Integrity Transparency Disclosure */}
            <div className="mx-auto mt-6 max-w-xl text-left rounded-2xl border border-slate-800 bg-slate-900/90 p-6 space-y-4 shadow-xl">
              <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                <span className="text-lg">🛡️</span>
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                  Academic Integrity Monitoring Notice
                </h3>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                To preserve academic authenticity, this session records observational browser signals for subsequent faculty review:
              </p>
              <ul className="text-xs text-slate-400 space-y-1.5 list-disc list-inside">
                <li><strong className="text-slate-300">Browser Focus & Tab Activity:</strong> Duration is recorded if you switch tabs or leave this window. Note: Focus events can have false positives (e.g., system popups, OS notifications, password managers, assistive software) and do not prove cheating.</li>
                <li><strong className="text-slate-300">Camera & Face Monitoring:</strong> Optional client-side presence and face-count detection using native browser ML when available. Brief glitches, lighting changes, absence, or multiple faces are recorded for human faculty review only; never automatically reduces marks.</li>
                <li><strong className="text-slate-300">Microphone & Speech:</strong> Used strictly for transcribing spoken answers. Web Speech API does not perform acoustic speaker diarization or store audio surveillance recordings.</li>
                <li><strong className="text-slate-300">Independent Scoring:</strong> Integrity signals <span className="text-amber-300">never</span> deduct marks or change your technical score automatically.</li>
                <li><strong className="text-slate-300">Privacy Guarantee:</strong> Stored locally in your browser session. Keystrokes, clipboard, and external history are never accessed.</li>
              </ul>

              {/* Recognition Language Selector */}
              <div className="pt-3 border-t border-slate-800/80 space-y-2">
                <label className="block text-xs font-semibold text-slate-300">
                  Spoken Recognition Language:
                </label>
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer text-slate-300 select-none">
                    <input
                      type="radio"
                      name="recognitionLang"
                      value="en-IN"
                      checked={recognitionLang === 'en-IN'}
                      onChange={() => setRecognitionLang('en-IN')}
                      className="text-blue-500 bg-slate-800 border-slate-700"
                    />
                    <span>English (India) <span className="text-slate-500">(en-IN — Recommended)</span></span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-slate-300 select-none">
                    <input
                      type="radio"
                      name="recognitionLang"
                      value="hi-IN"
                      checked={recognitionLang === 'hi-IN'}
                      onChange={() => setRecognitionLang('hi-IN')}
                      className="text-blue-500 bg-slate-800 border-slate-700"
                    />
                    <span>Hindi <span className="text-slate-500">(hi-IN)</span></span>
                  </label>
                </div>
                <p className="text-[11px] text-slate-500 leading-normal">
                  Note: Hindi recognition mode expects spoken Hindi. Browser speech engines may not reliably understand mixed Hinglish code terminology.
                </p>
              </div>

              {/* Consent & Camera Selection */}
              <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-300 select-none">
                  <input
                    type="checkbox"
                    checked={integrityNoticeAccepted}
                    onChange={(e) => setIntegrityNoticeAccepted(e.target.checked)}
                    className="mt-0.5 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-0 focus:ring-offset-0"
                  />
                  <span>
                    I acknowledge that browser focus activity is recorded and made available for human faculty review.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-300 select-none">
                  <input
                    type="checkbox"
                    checked={cameraOptIn}
                    onChange={(e) => setCameraOptIn(e.target.checked)}
                    className="mt-0.5 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-0 focus:ring-offset-0"
                  />
                  <span>
                    Enable Camera Video & Face-Presence Monitoring (Optional — client-side presence detection; no biometric identity profiling; lighting or brief glitches are non-punitive and never reduce scores automatically).
                  </span>
                </label>
              </div>
            </div>

            <div className="mt-8 flex items-center justify-center gap-4">
              <button
                onClick={startViva}
                disabled={!integrityNoticeAccepted}
                className="rounded-xl bg-blue-500 px-8 py-4 font-semibold transition hover:bg-blue-400 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Start Viva →
              </button>
              <a
                href="/faculty"
                className="rounded-xl border border-slate-700 bg-slate-900 px-6 py-4 font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                Faculty Review ↗
              </a>
            </div>

            {error && (
              <p className="mx-auto mt-5 max-w-md rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-400">
                {error}
              </p>
            )}
          </>
        ) : (
          <div className="flex flex-col gap-6">
            {storageError && (
              <div className="rounded-lg border border-amber-800 bg-amber-950/60 p-3 text-xs text-amber-300 text-left">
                ⚠️ Storage notice: {storageError}. Your interview continues normally.
              </div>
            )}

            {/* Explicit Confirmation Modal for Disabling Camera During Active Viva */}
            {showCameraDisableConfirm && (
              <div
                id="camera-disable-confirm-modal"
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
              >
                <div className="max-w-md w-full rounded-2xl border border-rose-800 bg-slate-950 p-6 text-left shadow-2xl space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="text-3xl">⚠️</span>
                    <div>
                      <h3 className="text-base font-bold text-rose-300">Disable Camera During Active Viva?</h3>
                      <p className="text-xs text-slate-400">Institutional Examination Policy</p>
                    </div>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    You are currently in an active viva examination. Disabling your camera will start a <strong className="text-rose-400">20-second device recovery timer</strong>. If your camera is not restored within 20 seconds, the examination will be terminated under university integrity policy.
                  </p>
                  <p className="text-xs text-slate-400">
                    Are you sure you want to turn off your camera?
                  </p>
                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      id="cancel-disable-camera-btn"
                      onClick={handleCancelDisableCamera}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white transition cursor-pointer"
                    >
                      Keep Camera On
                    </button>
                    <button
                      id="confirm-disable-camera-btn"
                      onClick={handleConfirmDisableCamera}
                      className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition cursor-pointer shadow-lg"
                    >
                      Yes, Disable Camera
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Device Recovery Countdown Alert */}
            {recoveryCountdownSeconds !== null && recoveryCountdownSeconds >= 0 && (
              <div
                id="device-recovery-countdown-warning"
                role="alert"
                className="rounded-xl border border-rose-600 bg-rose-950/90 p-4 text-left text-rose-200 shadow-2xl flex items-center justify-between animate-pulse"
              >
                <div className="flex items-center gap-3">
                  <span className="text-3xl">⏱️</span>
                  <div>
                    <p className="font-bold text-sm text-rose-100">
                      Required Device Disconnected: {session?.terminatedDevice ? (session.terminatedDevice === 'camera' ? 'Camera' : 'Microphone') : (micError ? 'Microphone' : 'Camera')}
                    </p>
                    <p className="text-xs text-rose-300 mt-0.5">
                      Continuous recovery countdown: <span className="font-bold text-white text-sm underline">{recoveryCountdownSeconds}s</span> remaining. If device is not restored before 0s, active viva will terminate automatically under integrity policy.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    if (micError || !audioStreamRef.current) {
                      enableMicrophone();
                    }
                    if ((session?.cameraRequired || cameraOptIn) && (cameraError || !mediaStreamRef.current)) {
                      enableCamera();
                    }
                  }}
                  className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500 whitespace-nowrap cursor-pointer shadow-md"
                >
                  🔄 Reconnect Now
                </button>
              </div>
            )}

            {/* Graduated Academic Integrity Enforcement Banner */}
            {policyEval && policyEval.stage !== 'NORMAL' && (
              <div
                id={`integrity-stage-${policyEval.stage.toLowerCase()}-banner`}
                role="alert"
                className={`rounded-xl border p-4 text-left shadow-xl flex items-center justify-between ${
                  policyEval.stage === 'FINAL_WARNING'
                    ? 'border-rose-600 bg-rose-950/80 text-rose-200'
                    : policyEval.stage === 'FLAGGED_FOR_REVIEW'
                    ? 'border-red-700 bg-red-950/90 text-red-200'
                    : 'border-amber-600 bg-amber-950/80 text-amber-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="text-2xl">
                    {policyEval.stage === 'FIRST_WARNING' ? '⚠️' : '🚨'}
                  </span>
                  <div>
                    <p className="font-bold text-sm text-white">{policyEval.warningTitle}</p>
                    <p className="text-xs mt-0.5 opacity-90">{policyEval.warningMessage}</p>
                    {policyEval.correctiveAction && (
                      <p className="text-xs mt-1 font-medium text-amber-300">
                        Required Corrective Action: {policyEval.correctiveAction}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className={`text-[11px] px-2.5 py-1 rounded-full font-bold uppercase border ${
                    policyEval.stage === 'FIRST_WARNING'
                      ? 'bg-amber-900/60 border-amber-700 text-amber-300'
                      : 'bg-rose-900/60 border-rose-700 text-rose-200'
                  }`}>
                    {policyEval.stage.replace('_', ' ')}
                  </span>
                  {policyEval.incidentCount > 0 && (
                    <p className="text-[10px] text-slate-400 mt-1">
                      {policyEval.incidentCount} incident{policyEval.incidentCount > 1 ? 's' : ''} logged
                    </p>
                  )}
                </div>
              </div>
            )}

            {focusWarning && (
              <div
                id="focus-integrity-warning"
                role="alert"
                className="rounded-xl border border-amber-600/80 bg-amber-950/80 p-4 text-left text-amber-200 shadow-xl flex items-center justify-between animate-pulse transition"
              >
                <div className="flex items-center gap-3">
                  <span className="text-2xl">⚠️</span>
                  <div>
                    <p className="font-semibold text-sm">{focusWarning}</p>
                    <p className="text-xs text-amber-300/80 mt-0.5">
                      Observational signal recorded for faculty review. Non-punitive (never reduces academic marks).
                    </p>
                  </div>
                </div>
                <span className="text-[11px] bg-amber-900/60 border border-amber-700/60 px-2.5 py-1 rounded-full text-amber-300 whitespace-nowrap">
                  Focus Signal
                </span>
              </div>
            )}

            {faceWarning && (
              <div
                id="face-detection-warning"
                role="alert"
                className="rounded-xl border border-amber-600/80 bg-amber-950/80 p-4 text-left text-amber-200 shadow-xl flex items-center justify-between animate-pulse transition"
              >
                <div className="flex items-center gap-3">
                  <span className="text-2xl">👤</span>
                  <div>
                    <p className="font-semibold text-sm">{faceWarning}</p>
                    <p className="text-xs text-amber-300/80 mt-0.5">
                      This is an observational signal for faculty review and does not affect your academic marks.
                    </p>
                  </div>
                </div>
                <span className="text-[11px] bg-amber-900/60 border border-amber-700/60 px-2.5 py-1 rounded-full text-amber-300 whitespace-nowrap">
                  Visibility Alert
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 px-5 py-4">
              <div className="text-left flex items-center gap-4">
                <div>
                  <p className="font-semibold">
                    Viva<span className="text-blue-400">AI</span>
                  </p>
                  <p className="text-sm text-slate-500">
                    Technical Viva — Computer Science
                  </p>
                </div>
                <div className="h-8 w-px bg-slate-800 mx-2"></div>
                <div>
                  <p className="text-xs text-slate-500">PHASE</p>
                  <p className="font-semibold text-blue-400">{session.currentPhase}</p>
                </div>
              </div>

              {/* Integrity status indicators */}
              <div className="flex items-center gap-3">
                <div className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-left">
                  <div className="flex items-center gap-1.5 font-medium text-slate-300">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>Integrity: Monitoring</span>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Tab & Window Telemetry
                  </div>
                </div>

                <button
                  id="camera-toggle-btn"
                  onClick={toggleCamera}
                  disabled={isCameraStarting}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${
                    cameraActive && isCameraLive
                      ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/50'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                  title={cameraActive && isCameraLive ? 'Click to disable camera' : 'Click to enable camera'}
                >
                  <span className={`h-2 w-2 rounded-full ${cameraActive && isCameraLive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`} />
                  <span>
                    {isCameraStarting
                      ? 'Camera: Starting...'
                      : cameraActive && isCameraLive
                      ? 'Camera: ON'
                      : 'Camera: OFF'}
                  </span>
                </button>

                <div className="text-right pl-2">
                  <p className="text-xs text-slate-500">TIME REMAINING</p>
                  <p className={`font-mono text-xl ${timeRemaining < 60000 ? 'text-red-400' : 'text-emerald-400'}`}>
                    {formattedTime}
                  </p>
                </div>
              </div>
            </div>


            <div className="grid grid-cols-3 gap-6 text-left">
              <div className="col-span-2 flex flex-col gap-6">
                <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/10 text-2xl">
                        🤖
                      </div>
                      <div className="text-left">
                        <p className="font-semibold">AI Examiner</p>
                        <div className="flex items-center gap-2 text-sm">
                          <span className={`h-2 w-2 rounded-full ${micState === 'LISTENING' ? "bg-emerald-400" : micState === 'PROCESSING' ? "bg-blue-400" : micState === 'AI_SPEAKING' ? "bg-purple-400" : "bg-slate-500"}`} />
                          <span className={micState === 'LISTENING' ? "text-emerald-400" : micState === 'PROCESSING' ? "text-blue-400" : micState === 'AI_SPEAKING' ? "text-purple-400" : "text-slate-400"}>
                            {micState === 'LISTENING' ? "Listening..." : micState === 'PROCESSING' ? "Processing..." : micState === 'AI_SPEAKING' ? "AI Speaking..." : "Ready"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-400 text-xs">Language:</span>
                      <select
                        id="recognition-lang-select"
                        value={recognitionLang}
                        onChange={(e) => setRecognitionLang(e.target.value as 'en-IN' | 'hi-IN')}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
                      >
                        <option value="en-IN">English (India)</option>
                        <option value="hi-IN">Hindi (hi-IN)</option>
                      </select>
                    </div>
                  </div>

                  <div className="mt-8 rounded-xl bg-slate-950 p-6 border border-slate-800">
                    <p className="text-xs text-slate-500 mb-2">CURRENT QUESTION</p>
                    <h2 className="text-xl font-semibold leading-relaxed text-slate-200">
                      {currentQuestion}
                    </h2>
                  </div>

                  {/* Interim Real-time Speech Preview (separate from finalized text) */}
                  {interimTranscript && (
                    <div id="interim-transcript-banner" className="mt-4 flex items-start gap-2.5 rounded-xl border border-blue-800/60 bg-blue-950/50 p-3.5 text-left text-xs text-blue-200">
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-blue-400 animate-ping" />
                      <div className="flex-1">
                        <span className="font-bold text-[10px] uppercase tracking-wider text-blue-400 block">
                          Real-time Speech (Interim)
                        </span>
                        <p className="italic text-blue-100 mt-0.5 text-sm">
                          &ldquo;{interimTranscript}&rdquo;
                        </p>
                      </div>
                    </div>
                  )}

                  {/* 5-second silence countdown banner + More Time button */}
                  {silenceCountdown !== null && micState === 'LISTENING' && (
                    <div
                      id="silence-countdown-banner"
                      role="status"
                      aria-live="polite"
                      className="mt-4 flex items-center justify-between rounded-xl border border-orange-700/60 bg-orange-950/60 px-4 py-3 text-sm text-orange-200 shadow-lg"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-500/20 border border-orange-600/40 text-lg font-bold text-orange-300 tabular-nums">
                          {silenceCountdown}
                        </span>
                        <div>
                          <p className="font-semibold text-[13px]">No speech detected — submitting in {silenceCountdown}s</p>
                          <p className="text-[11px] text-orange-300/70">Speak to reset the countdown, or click &ldquo;More Time&rdquo; to extend.</p>
                        </div>
                      </div>
                      <button
                        id="more-time-btn"
                        onClick={grantMoreTime}
                        className="ml-3 rounded-lg border border-orange-600/60 bg-orange-900/50 px-3 py-1.5 text-xs font-semibold text-orange-200 hover:bg-orange-800/60 hover:text-white transition cursor-pointer whitespace-nowrap"
                      >
                        ⏸ More Time
                      </button>
                    </div>
                  )}

                  {/* More Time granted banner */}
                  {moreTimeGranted && micState === 'LISTENING' && silenceCountdown === null && (
                    <div
                      id="more-time-active-banner"
                      role="status"
                      className="mt-4 flex items-center gap-3 rounded-xl border border-emerald-700/40 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-300"
                    >
                      <span className="text-lg">✋</span>
                      <div>
                        <p className="font-semibold text-[13px]">Extra time granted — take your time speaking</p>
                        <p className="text-[11px] text-emerald-400/70">Normal countdown resumes after your next pause.</p>
                      </div>
                    </div>
                  )}

                  {/* Student Answer Textarea (Editable & Typed fallback) */}
                  <div className="mt-5 text-left">
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="answer-textarea" className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                        Your Answer {speechSupported ? '(Spoken or Typed / Editable)' : '(Typed Fallback)'}
                      </label>
                      <span className="text-[11px] text-slate-500">
                        Edit or type before clicking Submit
                      </span>
                    </div>
                    <textarea
                      id="answer-textarea"
                      rows={3}
                      value={editableAnswer}
                      onChange={(e) => {
                        isManuallyEditedRef.current = true;
                        clearSilenceTimer();
                        setEditableAnswer(e.target.value);
                        editableAnswerRef.current = e.target.value;
                      }}
                      placeholder={
                        speechSupported
                          ? "Click microphone to speak, or type/edit your answer here..."
                          : "Speech recognition unavailable. Type your answer here..."
                      }
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-sm text-slate-200 placeholder-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 transition resize-y"
                    />
                    {!speechSupported && (
                      <p className="mt-1.5 text-xs text-amber-400/90">
                        ℹ️ Speech recognition is unsupported in this browser. You can type and submit your answer directly.
                      </p>
                    )}
                  </div>

                  <div className="mt-8 flex flex-col items-center justify-center gap-4">
                    <button
                      id="mic-toggle-btn"
                      onClick={toggleListening}
                      disabled={micState === 'PROCESSING' || micState === 'AI_SPEAKING' || !speechSupported}
                      className={`flex h-24 w-24 items-center justify-center rounded-full border-4 text-4xl transition-all ${
                        micState === 'LISTENING'
                          ? "border-emerald-500/40 bg-emerald-500/10 animate-pulse cursor-pointer shadow-lg shadow-emerald-500/20"
                          : micState === 'PROCESSING'
                          ? "border-blue-500/40 bg-blue-500/10 animate-pulse"
                          : micState === 'AI_SPEAKING'
                          ? "border-purple-500/40 bg-purple-500/10 animate-pulse"
                          : "border-slate-700 bg-slate-900 hover:bg-slate-800 cursor-pointer"
                      }`}
                      title={micState === 'LISTENING' ? "Click to stop and submit answer" : "Click to speak"}
                    >
                      {micState === 'PROCESSING' ? '⏳' : micState === 'AI_SPEAKING' ? '🤖' : '🎙️'}
                    </button>

                    {/* Action & Recovery Controls */}
                    <div className="flex items-center gap-3">
                      {(micState === 'LISTENING' || editableAnswer.trim().length > 0 || finalTranscriptAcc || interimTranscript) && (
                        <button
                          id="submit-answer-btn"
                          onClick={stopListeningAndSubmit}
                          disabled={micState === 'PROCESSING' || micState === 'AI_SPEAKING'}
                          className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 cursor-pointer shadow-md disabled:opacity-50"
                        >
                          ✓ Submit Answer
                        </button>
                      )}

                      {micState === 'LISTENING' && (
                        <button
                          id="cancel-listening-btn"
                          onClick={cancelListening}
                          className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-slate-700 cursor-pointer"
                        >
                          ✕ Cancel / Reset
                        </button>
                      )}

                      {micState === 'READY' && (editableAnswer.trim().length > 0 || finalTranscriptAcc || interimTranscript) && (
                        <button
                          id="clear-speech-btn"
                          onClick={cancelListening}
                          className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm text-slate-400 hover:text-white cursor-pointer"
                        >
                          Clear Text
                        </button>
                      )}
                    </div>

                    {error && (
                      <div id="viva-error-banner" className="max-w-md rounded-lg border border-amber-900/60 bg-amber-950/40 p-3 text-sm text-amber-300 text-center">
                        {error}
                      </div>
                    )}

                    {!speechSupported && <p className="text-red-400 mt-2 text-sm text-center">Speech Recognition not supported in this browser.</p>}
                    {!speechSynthesisSupported && <p className="text-yellow-400 mt-2 text-sm text-center">Speech Synthesis (TTS) not supported in this browser.</p>}
                  </div>
                </div>
              </div>

              <div className="col-span-1 rounded-2xl border border-slate-800 bg-slate-900 p-6 flex flex-col h-full max-h-[580px]">
                <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                    <span className="font-semibold text-slate-300 text-[11px]">Local Video Feed</span>
                    {cameraActive && isCameraLive ? (
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-emerald-950 border border-emerald-800/60 px-1.5 py-0.5 text-[9px] text-emerald-400 font-mono">
                          LIVE
                        </span>
                        {(!isModelSupported || modelLoadState === 'FAILED') && (
                          <span
                            id="detector-status-badge"
                            className="rounded bg-amber-950 border border-amber-800/60 px-1.5 py-0.5 text-[9px] text-amber-300 font-mono"
                            title="Face detector model is offline or unsupported on this device"
                          >
                            DETECTOR: {modelLoadState === 'FAILED' ? 'FAILED' : 'UNSUPPORTED'}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-[9px] text-slate-500 font-mono">
                        OFFLINE
                      </span>
                    )}
                  </div>

                  <div className="relative w-full h-32 rounded-lg bg-black border border-slate-800 overflow-hidden">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover rounded-lg"
                    />
                    {cameraActive && isCameraLive && (!isModelSupported || modelLoadState === 'FAILED') && (
                      <div
                        id="detector-status-overlay"
                        className="absolute top-1 right-1 left-1 rounded bg-slate-950/85 backdrop-blur-xs border border-amber-800/80 px-2 py-0.5 text-[10px] text-amber-300 flex items-center justify-between shadow-sm"
                      >
                        <span className="font-semibold">⚠️ Detector {modelLoadState === 'FAILED' ? 'Failed' : 'Unsupported'}</span>
                        <span className="text-[9px] text-slate-400 font-mono">Signals Paused</span>
                      </div>
                    )}
                    {!(cameraActive && isCameraLive) && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/90 border border-dashed border-slate-800 text-slate-500 text-xs p-3 text-center">
                        <span className="text-2xl mb-1">📷</span>
                        <p className="text-[11px] font-medium text-slate-400">
                          {(session?.cameraRequired || cameraOptIn)
                            ? (session?.recoveryDeadline && session.recoveryDeadline > 0
                                ? "Required camera offline — recovery in progress"
                                : "Required camera offline")
                            : "Camera disabled (audio-only viva)"}
                        </p>
                        <button
                          id="enable-camera-feed-btn"
                          onClick={enableCamera}
                          disabled={isCameraStarting}
                          className="mt-2 rounded bg-slate-800 border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                        >
                          {isCameraStarting ? "Starting..." : ((session?.cameraRequired || cameraOptIn) ? "Reconnect Camera" : "Enable Camera")}
                        </button>
                      </div>
                    )}
                  </div>

                  {cameraError && (
                    <p className="text-[10px] text-amber-400 mt-1.5 text-center">
                      ⚠️ {cameraError}
                    </p>
                  )}

                  {/* Development-Only Face Detection & Camera Status Panel */}
                  <div
                    id="face-detector-dev-panel"
                    className="mt-3 rounded-lg border border-blue-900/60 bg-slate-950/90 p-2.5 text-[11px] font-mono space-y-1.5 shadow-md"
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 pb-1">
                      <span className="font-bold text-blue-400 flex items-center gap-1.5">
                        <span className={`inline-block w-2 h-2 rounded-full ${isCameraLive ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                        DEV STATUS HUD
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                        isCameraLive ? 'bg-emerald-950 text-emerald-300 border border-emerald-800' : 'bg-slate-900 text-slate-400 border border-slate-800'
                      }`}>
                        CAMERA: {isCameraLive ? 'LIVE' : 'OFFLINE'}
                      </span>
                    </div>

                    <div className="space-y-1 pt-0.5">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Detector Readiness:</span>
                        <span className={`font-semibold ${
                          !isCameraLive
                            ? 'text-slate-500'
                            : modelLoadState === 'READY' && isModelSupported ? 'text-emerald-400' :
                          modelLoadState === 'LOADING' ? 'text-blue-400' :
                          modelLoadState === 'FAILED' ? 'text-rose-400' : 'text-amber-400'
                        }`}>
                          {!isCameraLive
                            ? 'OFFLINE (CAMERA INACTIVE)'
                            : `${modelLoadState} (${isModelSupported ? 'SUPPORTED' : 'UNSUPPORTED'})`}
                        </span>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-slate-500">Last Detection:</span>
                        <span className={`font-semibold ${
                          !isCameraLive
                            ? 'text-slate-500 italic'
                            : !detectorTelemetry || detectorTelemetry.faceCount < 0
                            ? 'text-slate-400 italic'
                            : detectorTelemetry.faceCount === 1
                            ? 'text-emerald-400'
                            : detectorTelemetry.faceCount > 1
                            ? 'text-rose-400'
                            : 'text-amber-400'
                        }`}>
                          {!isCameraLive
                            ? 'OFFLINE / UNAVAILABLE'
                            : !detectorTelemetry || detectorTelemetry.faceCount < 0
                            ? 'FRAME UNREADY / UNSUPPORTED'
                            : `${detectorTelemetry.method}: ${detectorTelemetry.faceCount} face(s)`}
                        </span>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-slate-500">Current Warning:</span>
                        <span className={`font-semibold truncate max-w-[150px] ${
                          !isCameraLive
                            ? 'text-slate-500'
                            : faceWarning ? 'text-amber-300' : focusWarning ? 'text-amber-300' : 'text-slate-500'
                        }`}>
                          {!isCameraLive ? 'None' : faceWarning ? 'Face Warning' : focusWarning ? 'Focus Warning' : 'None'}
                        </span>
                      </div>

                      {isCameraLive && detectorTelemetry?.diagnostics && (
                        <>
                          <div className="border-t border-slate-700/60 my-1 pt-1 text-[10px] space-y-0.5">
                            {detectorTelemetry.diagnostics.modelAsset && (
                              <div className="flex justify-between">
                                <span className="text-slate-400">Model:</span>
                                <span className="text-cyan-300 font-mono text-[9px] truncate max-w-[150px]">
                                  {detectorTelemetry.diagnostics.modelAsset.replace('.tflite', '')}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span className="text-slate-400">Frame:</span>
                              <span className="text-slate-300 font-mono">{detectorTelemetry.diagnostics.frameWidth}x{detectorTelemetry.diagnostics.frameHeight}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-400">Pipeline:</span>
                              <span className="text-slate-300 font-mono text-[9px]">
                                {detectorTelemetry.diagnostics.rawDetectionCount} raw &rarr; {detectorTelemetry.diagnostics.filteredCandidateCount} valid ({detectorTelemetry.diagnostics.finalDistinctFaceCount} distinct)
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-400">Distinct Faces:</span>
                              <span className={`font-mono font-bold ${detectorTelemetry.diagnostics.finalDistinctFaceCount > 1 ? 'text-rose-400' : detectorTelemetry.diagnostics.finalDistinctFaceCount === 1 ? 'text-emerald-400' : 'text-amber-400'}`}>
                                {detectorTelemetry.diagnostics.finalDistinctFaceCount}
                              </span>
                            </div>
                            {detectorTelemetry.diagnostics.confidences.length > 0 && (
                              <div className="flex justify-between">
                                <span className="text-slate-400">Confidence:</span>
                                <span className="text-slate-300 font-mono text-[9px]">[{detectorTelemetry.diagnostics.confidences.join(', ')}]</span>
                              </div>
                            )}
                            {detectorTelemetry.diagnostics.rejectionReasons && Object.keys(detectorTelemetry.diagnostics.rejectionReasons).length > 0 && (
                              <div className="flex justify-between text-amber-400/90 text-[9px]">
                                <span>Rejections:</span>
                                <span className="font-mono truncate max-w-[140px]">
                                  {Object.entries(detectorTelemetry.diagnostics.rejectionReasons).map(([r, count]) => `${r}:${count}`).join(', ')}
                                </span>
                              </div>
                            )}
                            {detectorTelemetry.diagnostics.detectorError && (
                              <div className="flex justify-between text-rose-400">
                                <span>Error:</span>
                                <span className="truncate max-w-[140px] font-mono">{detectorTelemetry.diagnostics.detectorError}</span>
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="text-[9px] text-slate-500 mt-1 text-center">
                    Observational signal only. Non-punitive.
                  </p>

                </div>
                <p className="font-semibold mb-4">Transcript</p>
                <div className="flex-1 overflow-y-auto pr-2 space-y-4">
                  {session.transcript.length === 0 ? (
                    <p className="text-sm text-slate-500 italic">No dialogue yet...</p>
                  ) : (
                    session.transcript.map((msg) => {
                      const turn = msg.turnId
                        ? session.turns.find(t => t.id === msg.turnId)
                        : (msg.speaker === 'STUDENT' ? session.turns.find(t => t.answer?.text === msg.text) : null);
                      const isSkipped = turn?.answer?.evaluation?.disposition === 'SKIPPED';
                      return (
                      <div key={msg.id} className={`flex flex-col ${msg.speaker === 'STUDENT' ? 'items-end' : 'items-start'}`}>
                        <div className={`text-[10px] text-slate-500 mb-1`}>{msg.speaker}</div>
                        <div className={`px-3 py-2 rounded-lg text-sm max-w-[90%] ${
                          msg.speaker === 'STUDENT'
                            ? 'bg-blue-600/20 border border-blue-500/30 text-blue-100'
                            : 'bg-slate-800 border border-slate-700 text-slate-300'
                        }`}>
                          {msg.text}
                        </div>
                        {turn && turn.answer?.evaluation && (
                          <div className={`mt-2 text-xs p-3 rounded border ${
                            isSkipped ? 'bg-slate-900 border-slate-700 text-slate-300' :
                            turn.answer.evaluation.relevance === 'OFF_TOPIC' ? 'bg-red-950/40 border-red-900/50 text-red-100' :
                            turn.answer.evaluation.level === 'STRONG' ? 'bg-emerald-950/40 border-emerald-900/50 text-emerald-100' :
                            turn.answer.evaluation.level === 'PARTIAL' ? 'bg-yellow-950/40 border-yellow-900/50 text-yellow-100' :
                            'bg-red-950/40 border-red-900/50 text-red-100'
                          }`}>
                            <div className="flex items-center justify-between text-[10px] text-slate-400 font-semibold mb-1.5 border-b border-slate-800/80 pb-1">
                              <span>Turn #{session.turns.indexOf(turn) + 1} Feedback &bull; {turn.question.topic}</span>
                              <span className="font-mono text-[9px] opacity-75">{turn.question.id}</span>
                            </div>
                            <p className="text-[10px] text-slate-400 italic mb-2">Q: {turn.question.text}</p>
                            <div className="flex items-center justify-between mb-2">
                              <span className={`font-bold ${
                                isSkipped ? 'text-slate-400' :
                                turn.answer.evaluation.relevance === 'OFF_TOPIC' ? 'text-red-400' :
                                turn.answer.evaluation.level === 'STRONG' ? 'text-emerald-400' :
                                turn.answer.evaluation.level === 'PARTIAL' ? 'text-yellow-400' : 'text-red-400'
                              }`}>
                                [{isSkipped ? 'SKIPPED' : turn.answer.evaluation.relevance === 'OFF_TOPIC' ? 'OFF TOPIC' : turn.answer.evaluation.level}]
                              </span>
                              <span className="opacity-80">Score: {turn.answer.evaluation.score}/5</span>
                            </div>
                            <p className="mb-2 italic text-[11px] opacity-90">&ldquo;{turn.answer.evaluation.reason}&rdquo;</p>

                            {!isSkipped && turn.answer.evaluation.relevance !== 'OFF_TOPIC' && (
                              <>
                                {turn.answer.evaluation.matchedConcepts.length > 0 && (
                                  <div className="mb-1">
                                    <span className="font-semibold text-[10px] uppercase opacity-75">Concepts covered:</span>
                                    {turn.answer.evaluation.matchedConcepts.map((c, i) => (
                                      <div key={i} className="text-[11px] flex items-center gap-1">
                                        <span className="text-emerald-400">✓</span> {c}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {turn.answer.evaluation.missingConcepts.length > 0 && (
                                  <div>
                                    <span className="font-semibold text-[10px] uppercase opacity-75">Missing:</span>
                                    {turn.answer.evaluation.missingConcepts.map((c, i) => (
                                      <div key={i} className="text-[11px] flex items-center gap-1 opacity-70">
                                        <span className="text-red-400">○</span> {c}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )})
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
