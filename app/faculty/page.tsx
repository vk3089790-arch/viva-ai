"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  vivaStorage,
  getFacultyAuthKey,
  setFacultyAuthKey,
  clearFacultyAuthKey,
} from "../../lib/services/sessionStorage";
import {
  VivaSession,
  VivaTurn,
  IntegrityEvent,
  IntegrityCategory,
  IntegritySeverity,
  FacultyDecisionType,
  SessionFacultyDecision,
  EnforcementStage,
  SessionStatus,
  ScoreEvidence,
} from "../../lib/types";
import { scoringService } from "../../lib/services/scoringService";
import { integrityPolicyService } from "../../lib/services/integrityPolicyService";

export default function FacultyReviewPage() {
  const [sessions, setSessions] = useState<VivaSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'COMPLETED' | 'IN_PROGRESS' | 'TERMINATED'>('ALL');
  const [selectedSession, setSelectedSession] = useState<VivaSession | null>(null);
  const [notification, setNotification] = useState<string | null>(null);

  // Faculty Authentication state
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [facultyKeyInput, setFacultyKeyInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Tab & Review state for modal
  const [activeModalTab, setActiveModalTab] = useState<'TURNS' | 'INTEGRITY' | 'TRANSCRIPT' | 'PHASES'>('TURNS');
  const [editingReviewEventId, setEditingReviewEventId] = useState<string | null>(null);
  const [reviewDecision, setReviewDecision] = useState<FacultyDecisionType>('NO_CONCERN');
  const [reviewReason, setReviewReason] = useState<string>('');
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Session-Level Faculty Decision state (Section 5 & 6)
  const [sessionDecisionType, setSessionDecisionType] = useState<SessionFacultyDecision['type']>('NO_PENALTY');
  const [evaluatorId, setEvaluatorId] = useState('Faculty Evaluator');
  const [sessionJustification, setSessionJustification] = useState('');
  const [penaltyPercentage, setPenaltyPercentage] = useState<number | undefined>(undefined);
  const [sessionDecisionError, setSessionDecisionError] = useState<string | null>(null);
  const [isSavingDecision, setIsSavingDecision] = useState(false);

  // Manual Flag Modal State
  const [showManualFlagModal, setShowManualFlagModal] = useState(false);
  const [manualCategory, setManualCategory] = useState<IntegrityCategory>('MANUAL_FACULTY_FLAG');
  const [manualSeverity, setManualSeverity] = useState<IntegritySeverity>('MEDIUM');
  const [manualDesc, setManualDesc] = useState('');
  const [manualEvidence, setManualEvidence] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  // Turn-Level Faculty Override state
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null);
  const [turnCorrectedTranscript, setTurnCorrectedTranscript] = useState<string>('');
  const [turnOverrideScore, setTurnOverrideScore] = useState<number | ''>('');
  const [turnOverrideReason, setTurnOverrideReason] = useState<string>('');
  const [turnOverrideError, setTurnOverrideError] = useState<string | null>(null);
  const [isSavingTurnOverride, setIsSavingTurnOverride] = useState(false);

  const loadSessions = async () => {
    setLoading(true);
    try {
      const all = await vivaStorage.getAllSessions();
      setSessions(all);
    } catch (err: unknown) {
      console.error("Failed to load sessions:", err);
      const msg = err instanceof Error ? err.message : "Failed to read stored sessions.";
      if (msg.includes('401') || msg.includes('Faculty access')) {
        setIsAuthenticated(false);
        setAuthError("Session expired or unauthorized. Please re-enter your faculty key.");
      } else {
        setNotification(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const existingKey = getFacultyAuthKey();
    if (existingKey) {
      setIsAuthenticated(true);
      loadSessions();
    } else {
      setLoading(false);
    }
  }, []);

  // Sync session-level faculty decision form when modal target changes
  useEffect(() => {
    if (selectedSession?.facultyDecision) {
      setSessionDecisionType(selectedSession.facultyDecision.type);
      setEvaluatorId(selectedSession.facultyDecision.evaluatorId || 'Faculty Evaluator');
      setSessionJustification(selectedSession.facultyDecision.justification || '');
      setPenaltyPercentage(selectedSession.facultyDecision.penaltyPercentage);
    } else {
      setSessionDecisionType('NO_PENALTY');
      setEvaluatorId('Faculty Evaluator');
      setSessionJustification('');
      setPenaltyPercentage(undefined);
    }
    setSessionDecisionError(null);
  }, [selectedSession?.id]);

  const handleSaveSessionDecision = async () => {
    if (!selectedSession) return;
    if ((sessionDecisionType === 'CONFIRMED_VIOLATION' || (penaltyPercentage !== undefined && penaltyPercentage > 0)) && !sessionJustification.trim()) {
      setSessionDecisionError('A written justification is required for confirmed violations or penalty assessments.');
      return;
    }

    setSessionDecisionError(null);
    setIsSavingDecision(true);
    try {
      const decisionPayload: SessionFacultyDecision = {
        decision: sessionDecisionType || 'NO_PENALTY',
        type: sessionDecisionType,
        reason: sessionJustification.trim(),
        justification: sessionJustification.trim(),
        evaluatorId: evaluatorId.trim() || 'Faculty Evaluator',
        timestamp: Date.now(),
        penaltyPercentage: penaltyPercentage !== undefined && penaltyPercentage > 0 ? Number(penaltyPercentage) : undefined,
      };

      const res = await vivaStorage.saveSessionFacultyDecision(selectedSession.id, decisionPayload);
      if (res.success && res.data) {
        setSelectedSession(res.data);
        setSessions(prev => prev.map(s => s.id === res.data!.id ? res.data! : s));
        showNotification('Session-level faculty decision saved successfully.');
      } else {
        setSessionDecisionError(res.error || 'Failed to save faculty decision.');
      }
    } catch (err: unknown) {
      setSessionDecisionError(err instanceof Error ? err.message : 'Error submitting faculty decision.');
    } finally {
      setIsSavingDecision(false);
    }
  };

  const handleAuthenticate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!facultyKeyInput.trim()) {
      setAuthError("Please enter your faculty secret key.");
      return;
    }

    setAuthError(null);
    setIsVerifying(true);
    try {
      const res = await fetch("/api/auth/faculty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: facultyKeyInput.trim() }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setFacultyAuthKey(data.token || facultyKeyInput.trim());
        setIsAuthenticated(true);
        setFacultyKeyInput("");
        loadSessions();
      } else {
        setAuthError(data.error || "Invalid faculty key. Access denied.");
      }
    } catch {
      setAuthError("Could not reach backend authentication service.");
    } finally {
      setIsVerifying(false);
    }
  };

  const handleLogout = () => {
    clearFacultyAuthKey();
    setIsAuthenticated(false);
    setSessions([]);
    setSelectedSession(null);
    showNotification("Faculty session locked.");
  };

  const showNotification = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  };

  const handleDeleteSession = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Are you sure you want to delete this session audit record?")) return;
    const res = await vivaStorage.deleteSession(id);
    if (res.success) {
      showNotification("Session audit deleted.");
      if (selectedSession?.id === id) setSelectedSession(null);
      loadSessions();
    } else {
      showNotification(res.error || "Failed to delete session.");
    }
  };

  const handleClearAll = async () => {
    if (!confirm("Are you sure you want to delete ALL stored sessions? This cannot be undone.")) return;
    await vivaStorage.clearAllSessions();
    setSelectedSession(null);
    showNotification("All session audits cleared.");
    loadSessions();
  };

  const handleStartReview = (event: IntegrityEvent) => {
    setEditingReviewEventId(event.id);
    setReviewDecision((event.facultyDecision as FacultyDecisionType) || 'NO_CONCERN');
    setReviewReason(event.facultyReview?.reason || '');
    setReviewError(null);
  };

  const handleSaveReview = async (sessionId: string, eventId: string) => {
    if (reviewDecision === 'CONFIRMED_VIOLATION' && !reviewReason.trim()) {
      setReviewError('A written reason is required for a confirmed policy violation.');
      return;
    }

    setReviewError(null);
    const res = await vivaStorage.updateIntegrityReview(sessionId, eventId, {
      decision: reviewDecision,
      reason: reviewReason.trim() || undefined,
      timestamp: Date.now(),
      reviewerId: 'faculty-evaluator'
    });

    if (res.success) {
      showNotification('Faculty review decision recorded. Original event preserved.');
      setEditingReviewEventId(null);
      const updated = await vivaStorage.getSession(sessionId);
      if (updated) setSelectedSession(updated);
      loadSessions();
    } else {
      setReviewError(res.error || 'Failed to update review');
    }
  };

  const handleCreateManualFlag = async (sessionId: string) => {
    if (!manualDesc.trim()) {
      setManualError('Description is required.');
      return;
    }

    setManualError(null);
    const flagEvent: IntegrityEvent = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `flag-${Date.now()}`,
      sessionId,
      timestamp: Date.now(),
      category: manualCategory,
      severity: manualSeverity,
      description: manualDesc.trim(),
      evidence: manualEvidence.trim() || 'Manual flag added during faculty inspection.',
      reviewed: true,
      facultyDecision: 'NEEDS_FURTHER_REVIEW',
      facultyReview: {
        decision: 'NEEDS_FURTHER_REVIEW',
        reason: manualDesc.trim(),
        timestamp: Date.now(),
        reviewerId: 'faculty-evaluator'
      }
    };

    const res = await vivaStorage.saveIntegrityEvent(sessionId, flagEvent);
    if (res.success) {
      showNotification('Manual faculty flag added.');
      setShowManualFlagModal(false);
      setManualDesc('');
      setManualEvidence('');
      const updated = await vivaStorage.getSession(sessionId);
      if (updated) setSelectedSession(updated);
      loadSessions();
    } else {
      setManualError(res.error || 'Failed to save flag');
    }
  };

  const handleSaveTurnOverride = async (turnId: string) => {
    if (!selectedSession) return;
    if (turnOverrideScore !== '' && (Number(turnOverrideScore) < 0 || Number(turnOverrideScore) > 5)) {
      setTurnOverrideError('Score must be between 0 and 5.');
      return;
    }
    if (!turnOverrideReason.trim()) {
      setTurnOverrideError('Faculty justification / reason is mandatory for any audit record modification.');
      return;
    }

    setIsSavingTurnOverride(true);
    setTurnOverrideError(null);
    try {
      const res = await fetch(`/api/sessions/${selectedSession.id}/turn-override`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${getFacultyAuthKey()}`,
        },
        body: JSON.stringify({
          turnId,
          correctedTranscript: turnCorrectedTranscript.trim() || undefined,
          overrideScore: turnOverrideScore !== '' ? Number(turnOverrideScore) : undefined,
          overrideReason: turnOverrideReason.trim(),
          evaluatorId: evaluatorId || 'Faculty Evaluator',
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to save turn override.');
      }

      const updated = await res.json();
      setSelectedSession(updated);
      setSessions(prev => prev.map(s => s.id === updated.id ? updated : s));
      setEditingTurnId(null);
      showNotification('Turn audit record and provisional score updated successfully.');
      await loadSessions();
    } catch (err: unknown) {
      setTurnOverrideError(err instanceof Error ? err.message : 'Failed to update turn.');
    } finally {
      setIsSavingTurnOverride(false);
    }
  };

  const filteredSessions = sessions.filter((s) => {
    const term = searchTerm.toLowerCase();
    const matchesSearch =
      s.studentId.toLowerCase().includes(term) ||
      s.id.toLowerCase().includes(term);

    const isTerminated = s.status === 'TERMINATED';
    const isCompleted = (s.currentPhase === 'COMPLETE' || s.endTime !== undefined) && !isTerminated;
    const isInProgress = !isCompleted && !isTerminated;

    const matchesStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'COMPLETED' && isCompleted) ||
      (statusFilter === 'IN_PROGRESS' && isInProgress) ||
      (statusFilter === 'TERMINATED' && isTerminated);

    return matchesSearch && matchesStatus;
  });

  const completedSessions = sessions.filter(s => (s.currentPhase === 'COMPLETE' || s.endTime !== undefined) && s.status !== 'TERMINATED');
  const inProgressSessions = sessions.filter(s => s.currentPhase !== 'COMPLETE' && s.endTime === undefined && s.status !== 'TERMINATED');
  const terminatedSessions = sessions.filter(s => s.status === 'TERMINATED');
  const averageScore = completedSessions.length > 0
    ? Math.round(
        completedSessions.reduce((acc, s) => acc + (s.score?.totalScore || 0), 0) /
          completedSessions.length
      )
    : 0;

  const formatDate = (timestamp?: number) => {
    if (!timestamp) return "—";
    return new Date(timestamp).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  };

  const formatDuration = (start: number, end?: number, status?: SessionStatus | string) => {
    if (!end) {
      if (status === 'COMPLETED' || status === 'TERMINATED') {
        return "—";
      }
      return "In progress";
    }
    const ms = Math.max(0, end - start);
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}m ${s}s`;
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 md:p-10 font-sans">
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Navigation & Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <div className="flex items-center gap-3">
              <span className="h-3 w-3 rounded-full bg-blue-500 animate-pulse" />
              <h1 className="text-3xl font-bold tracking-tight text-white">
                Faculty Review & Audit Log
              </h1>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              Inspect adaptive questions, transcribed student answers, deterministic evaluations, and rubric scores.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              ← Student Viva
            </Link>
            {isAuthenticated ? (
              <>
                <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-emerald-950/80 border border-emerald-800 px-3 py-1.5 text-xs font-medium text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  Authenticated
                </span>
                <button
                  onClick={handleLogout}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
                >
                  🔒 Lock
                </button>
                <button
                  onClick={loadSessions}
                  className="rounded-xl bg-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
                >
                  🔄 Refresh
                </button>
                {sessions.length > 0 && (
                  <button
                    onClick={handleClearAll}
                    className="rounded-xl border border-red-900/40 bg-red-950/20 px-3 py-2.5 text-xs text-red-400 transition hover:bg-red-900/40"
                  >
                    Clear All
                  </button>
                )}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 border border-slate-800 px-3 py-1.5 text-xs font-medium text-slate-400">
                🔒 Locked
              </span>
            )}
          </div>
        </div>

        {/* Notifications banner */}
        {notification && (
          <div className="rounded-xl border border-blue-800 bg-blue-950/40 p-4 text-sm text-blue-300">
            {notification}
          </div>
        )}

        {/* Security & Persistence Architecture Notice */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-emerald-900/60 bg-emerald-950/20 p-4 text-xs text-emerald-300 leading-relaxed">
            <span className="font-bold uppercase tracking-wider block mb-1 text-emerald-200">
              🛡️ Centralized Persistence Active
            </span>
            Audits are stored centrally via <code className="text-emerald-400">VivaStorageAdapter</code> in a persistent relational SQLite engine with WAL mode. Cross-client faculty inspection and live updates are enabled.
          </div>
          <div className="rounded-xl border border-blue-900/60 bg-blue-950/20 p-4 text-xs text-blue-300 leading-relaxed">
            <span className="font-bold uppercase tracking-wider block mb-1 text-blue-200">
              🔑 Role-Based Access Boundary
            </span>
            Faculty access requires constant-time secret key verification. Student endpoints are restricted via cryptographically signed HMAC-SHA256 session tokens.
          </div>
        </div>

        {/* Authentication Gate */}
        {!isAuthenticated && (
          <div className="max-w-md mx-auto my-12 rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl backdrop-blur">
            <div className="text-center space-y-2 mb-6">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-blue-600/20 text-blue-400 text-2xl mb-2">
                🔒
              </div>
              <h2 className="text-xl font-bold text-white">Faculty Portal Authentication</h2>
              <p className="text-xs text-slate-400">
                Enter your authorized faculty evaluator key to inspect student submissions, deterministic scoring, and proctoring logs.
              </p>
            </div>

            <form onSubmit={handleAuthenticate} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  Faculty Secret Key
                </label>
                <input
                  type="password"
                  value={facultyKeyInput}
                  onChange={(e) => setFacultyKeyInput(e.target.value)}
                  placeholder="Enter faculty secret key"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  autoFocus
                />
              </div>

              {authError && (
                <div className="rounded-lg border border-red-900/50 bg-red-950/30 p-3 text-xs text-red-300">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={isVerifying}
                className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow transition hover:bg-blue-500 disabled:opacity-50"
              >
                {isVerifying ? "Verifying Access..." : "Unlock Faculty Dashboard"}
              </button>

              <p className="text-center text-[11px] text-slate-500">
                Configured via <code className="text-slate-400">FACULTY_SECRET_KEY</code> environment variable
              </p>
            </form>
          </div>
        )}

        {isAuthenticated && (
          <>
            {/* Stats Row */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <p className="text-xs font-medium text-slate-400">TOTAL SESSIONS</p>
                <p className="mt-2 text-3xl font-bold text-white">{sessions.length}</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <p className="text-xs font-medium text-slate-400">COMPLETED</p>
                <p className="mt-2 text-3xl font-bold text-emerald-400">{completedSessions.length}</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <p className="text-xs font-medium text-slate-400">IN PROGRESS</p>
                <p className="mt-2 text-3xl font-bold text-amber-400">{inProgressSessions.length}</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <p className="text-xs font-medium text-slate-400">TERMINATED</p>
                <p className="mt-2 text-3xl font-bold text-rose-400">{terminatedSessions.length}</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <p className="text-xs font-medium text-slate-400">AVG COMPLETED SCORE</p>
                <p className="mt-2 text-3xl font-bold text-blue-400">
                  {completedSessions.length > 0 ? `${averageScore} / 100` : "—"}
                </p>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
              <div className="relative w-full sm:w-80">
                <input
                  type="text"
                  placeholder="Search by student or session ID..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <span className="text-xs text-slate-400 mr-1">Status:</span>
                {(['ALL', 'COMPLETED', 'IN_PROGRESS', 'TERMINATED'] as const).map((status) => (
                  <button
                    key={status}
                    onClick={() => setStatusFilter(status)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      statusFilter === status
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {status === 'ALL' ? 'All' : status === 'COMPLETED' ? 'Completed' : status === 'IN_PROGRESS' ? 'In Progress' : 'Terminated'}
                  </button>
                ))}
              </div>
            </div>

        {/* Sessions Table */}
        {loading ? (
          <div className="text-center py-16 text-slate-500 text-sm">
            Loading session records...
          </div>
        ) : filteredSessions.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-12 text-center text-slate-400">
            <p className="text-lg font-medium text-slate-300">No sessions match your filter.</p>
            <p className="text-sm mt-1 text-slate-500">
              Start a viva from the home page to record questions, answers, and evaluations.
            </p>
            <Link
              href="/"
              className="mt-6 inline-block rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"
            >
              Start New Viva →
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-6 py-4">Student ID</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4">Enforcement Stage</th>
                  <th className="px-6 py-4">Review Required</th>
                  <th className="px-6 py-4">Started At</th>
                  <th className="px-6 py-4">Duration</th>
                  <th className="px-6 py-4">Questions</th>
                  <th className="px-6 py-4">Score</th>
                  <th className="px-6 py-4">Distinct Incidents</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredSessions.map((s) => {
                  const isTerminated = s.status === 'TERMINATED';
                  const isCompleted = !isTerminated && (s.status === 'COMPLETED' || s.currentPhase === 'COMPLETE' || s.endTime !== undefined);
                  const sessionStatus: SessionStatus = isTerminated ? 'TERMINATED' : isCompleted ? 'COMPLETED' : 'IN_PROGRESS';
                  const policyEval = integrityPolicyService.evaluatePolicy({
                    ...s,
                    status: sessionStatus,
                  });
                  const stage = s.enforcementStage || policyEval.stage;
                  const mandatoryReview = policyEval.mandatoryReview;
                  const distinctCount = policyEval.incidentCount;

                  return (
                    <tr
                      key={s.id}
                      onClick={() => setSelectedSession(s)}
                      className="cursor-pointer transition hover:bg-slate-800/40"
                    >
                      <td className="px-6 py-4">
                        <span className="font-semibold text-slate-100">{s.studentId}</span>
                        <span className="block text-[11px] font-mono text-slate-500">{s.id.slice(0, 8)}...</span>
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border ${
                            isTerminated
                              ? 'bg-rose-950 text-rose-300 border-rose-800/80 font-bold'
                              : isCompleted
                              ? s.isInterrupted
                                ? 'bg-amber-950 text-amber-300 border-amber-800/80 font-semibold'
                                : 'bg-emerald-950 text-emerald-400 border-emerald-800/50'
                              : 'bg-amber-950 text-amber-400 border-amber-800/50'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isTerminated ? 'bg-rose-400' : isCompleted ? (s.isInterrupted ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-amber-400'
                            }`}
                          />
                          {isTerminated ? 'Terminated' : isCompleted ? (s.isInterrupted ? 'Completed (Interrupted)' : 'Completed') : 'In Progress'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-block px-2.5 py-1 rounded text-xs font-bold uppercase border ${
                          stage === 'TERMINATED'
                            ? 'bg-rose-950/80 text-rose-300 border-rose-800'
                            : stage === 'FLAGGED_FOR_REVIEW'
                            ? 'bg-red-950 text-red-300 border-red-800'
                            : stage === 'FINAL_WARNING'
                            ? 'bg-rose-950 text-rose-300 border-rose-800'
                            : stage === 'FIRST_WARNING'
                            ? 'bg-amber-950 text-amber-300 border-amber-800'
                            : 'bg-slate-900 text-slate-400 border-slate-800'
                        }`}>
                          {stage.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        {s.facultyDecision ? (
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border ${
                            (s.facultyDecision.type || s.facultyDecision.decision) === 'CONFIRMED_VIOLATION'
                              ? 'bg-rose-950/90 border-rose-700 text-rose-300'
                              : 'bg-emerald-950/90 border-emerald-700 text-emerald-300'
                          }`}>
                            {(s.facultyDecision.type || s.facultyDecision.decision) === 'CONFIRMED_VIOLATION'
                              ? '⚠️ Violation Confirmed'
                              : (s.facultyDecision.type || s.facultyDecision.decision) === 'DISMISSED_FALSE_POSITIVE'
                              ? '✓ False Positive Dismissed'
                              : (s.facultyDecision.type || s.facultyDecision.decision) === 'RESTART_REQUESTED'
                              ? '✓ Restart Authorized'
                              : '✓ Cleared (No Penalty)'}
                          </span>
                        ) : mandatoryReview ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-950/90 border border-amber-700 text-amber-300">
                            ⚠️ Review Required
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">Normal</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-300">{formatDate(s.startTime)}</td>
                      <td className="px-6 py-4 text-slate-300">{formatDuration(s.startTime, s.endTime, sessionStatus)}</td>
                      <td className="px-6 py-4 text-slate-300">{s.turns.length} turns</td>
                      <td className="px-6 py-4">
                        {(() => {
                          const effScore = s.score || ((isCompleted || isTerminated) ? scoringService.calculateFinalScore(s) : null);
                          if (effScore) {
                            return (
                              <div>
                                <span className="font-bold text-blue-400">{effScore.totalScore} / 100</span>
                                {s.originalScore && s.originalScore.totalScore !== effScore.totalScore && (
                                  <span className="block text-[10px] text-slate-500">Orig: {s.originalScore.totalScore}</span>
                                )}
                              </div>
                            );
                          }
                          if (isCompleted || isTerminated) {
                            return <span className="text-slate-400 text-xs font-medium">N/A (Not Assessed)</span>;
                          }
                          return <span className="text-amber-400 text-xs font-medium">In Progress</span>;
                        })()}
                      </td>
                      <td className="px-6 py-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                                distinctCount >= 2
                                  ? 'bg-rose-950/80 border-rose-800 text-rose-300'
                                  : distinctCount === 1
                                  ? 'bg-amber-950/80 border-amber-800 text-amber-300'
                                  : 'bg-slate-800/80 border-slate-700 text-slate-400'
                              }`}
                            >
                              🛡️ {distinctCount} incident{distinctCount === 1 ? '' : 's'}
                            </span>
                            {s.facultyDecision && (
                              <span className="text-[10px] text-emerald-400 font-bold" title="Faculty decision recorded">
                                ✓ Decided
                              </span>
                            )}
                          </div>
                          {policyEval.categoriesInvolved.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {policyEval.categoriesInvolved.map((cat, i) => (
                                <span key={i} className="text-[10px] bg-slate-800 px-1.5 py-0.2 rounded text-slate-300 font-mono">
                                  {cat.replace(/_/g, ' ')}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-6 py-4 text-right space-x-2">
                        <button
                          onClick={() => setSelectedSession(s)}
                          className="rounded-lg bg-blue-600/20 border border-blue-500/40 px-3 py-1.5 text-xs font-semibold text-blue-300 hover:bg-blue-600/30"
                        >
                          Inspect Audit
                        </button>
                        <button
                          onClick={(e) => handleDeleteSession(s.id, e)}
                          className="rounded-lg px-2.5 py-1.5 text-xs text-red-400 hover:bg-red-950/40"
                          title="Delete session record"
                        >
                          🗑️
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
          </>
        )}

        {/* Detail Inspection Modal */}
        {selectedSession && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto">
            <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 md:p-8 space-y-6">
              {/* Header */}
              <div className="flex items-start justify-between border-b border-slate-800 pb-4">
                <div>
                  <div className="flex items-center gap-3">
                    <h2 className="text-2xl font-bold text-white">
                      Session Audit: {selectedSession.studentId}
                    </h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold border ${
                        selectedSession.status === 'TERMINATED'
                          ? 'bg-rose-950/80 text-rose-300 border-rose-800'
                          : selectedSession.currentPhase === 'COMPLETE' || selectedSession.endTime
                          ? selectedSession.isInterrupted
                            ? 'bg-amber-950/80 text-amber-300 border-amber-800'
                            : 'bg-emerald-950/80 text-emerald-400 border-emerald-800'
                          : 'bg-amber-950/80 text-amber-400 border-amber-800'
                      }`}
                    >
                      {selectedSession.status === 'TERMINATED'
                        ? '🛑 Terminated'
                        : selectedSession.currentPhase === 'COMPLETE' || selectedSession.endTime
                        ? selectedSession.isInterrupted
                          ? '⚠️ Completed (Interrupted / Partial)'
                          : 'Completed'
                        : 'In Progress'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-mono text-slate-500">
                    ID: {selectedSession.id}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedSession(null)}
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  ✕
                </button>
              </div>

              {/* Timestamps & Summary Info */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4 p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                <div>
                  <span className="text-slate-500 block">STARTED</span>
                  <span className="font-semibold text-slate-200">{formatDate(selectedSession.startTime)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">FINISHED</span>
                  <span className="font-semibold text-slate-200">{formatDate(selectedSession.endTime)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">DURATION</span>
                  <span className="font-semibold text-slate-200">{formatDuration(selectedSession.startTime, selectedSession.endTime, selectedSession.status)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">PHASE STATUS</span>
                  <span className={`font-semibold ${
                    selectedSession.isInterrupted
                      ? 'text-rose-400'
                      : (selectedSession.completedPhases?.length === 6)
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}>
                    {selectedSession.isInterrupted
                      ? 'INTERRUPTED'
                      : (selectedSession.completedPhases?.length === 6)
                      ? 'ALL 6 PHASES COMPLETED'
                      : `${selectedSession.completedPhases?.length || 0}/6 PHASES`}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">FINAL SCORE</span>
                  <span className="font-bold text-blue-400 text-sm">
                    {(() => {
                      const isTerm = selectedSession.status === 'TERMINATED';
                      const isComp = selectedSession.status === 'COMPLETED' || selectedSession.currentPhase === 'COMPLETE' || !!selectedSession.endTime;
                      const effScore = selectedSession.score || (
                        (isComp || isTerm)
                          ? scoringService.calculateFinalScore(selectedSession)
                          : null
                      );
                      if (effScore) {
                        return `${effScore.totalScore} / 100`;
                      }
                      if (isComp || isTerm) {
                        return 'N/A (Not Assessed)';
                      }
                      return 'In Progress';
                    })()}
                  </span>
                </div>
              </div>

              {/* Interruption Notice Banner */}
              {selectedSession.isInterrupted && selectedSession.status !== 'TERMINATED' && (
                <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-800/80 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between font-bold text-amber-200">
                    <span>⚠️ Incomplete / Interrupted Viva Session</span>
                    <span className="uppercase text-[10px] bg-amber-900/80 px-2 py-0.5 rounded border border-amber-700">
                      Phases: {selectedSession.completedPhases?.length || 0}/6 Completed
                    </span>
                  </div>
                  <p className="text-slate-300">
                    This session finalized early ({formatDuration(selectedSession.startTime, selectedSession.endTime, selectedSession.status)}) before completing all 6 viva phases.
                    Evaluation and rubric scores reflect provisional assessment from completed turns only.
                  </p>
                </div>
              )}

              {/* Termination Notice Banner */}
              {selectedSession.status === 'TERMINATED' && (
                <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-800/80 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between font-bold text-rose-200">
                    <span>🛑 Terminated under Academic Integrity & Device Availability Policy</span>
                    {selectedSession.terminatedDevice && (
                      <span className="uppercase text-[10px] bg-rose-900/80 px-2 py-0.5 rounded border border-rose-700">
                        Device: {selectedSession.terminatedDevice}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-300">
                    Reason: {selectedSession.terminationReason || 'Required device unavailable past 20-second continuous recovery window'}
                  </p>
                  <p className="text-slate-400 text-[11px]">
                    Preserved: All {selectedSession.turns.length} completed turns, transcripts, and rubric assessments were preserved at interruption.
                  </p>
                </div>
              )}

              {/* Authoritative Faculty Decision Banner */}
              {selectedSession.facultyDecision && (
                <div className="p-4 rounded-xl bg-blue-950/40 border border-blue-800/80 space-y-2 text-xs">
                  <div className="flex items-center justify-between font-bold">
                    <span className="text-blue-300 flex items-center gap-2">
                      <span>⚖️ Authoritative Faculty Determination:</span>
                      <span className="uppercase px-2.5 py-0.5 rounded bg-blue-900 border border-blue-700 text-blue-200 text-[10px]">
                        {(selectedSession.facultyDecision.decision || selectedSession.facultyDecision.type || 'NO_PENALTY').replace(/_/g, ' ')}
                      </span>
                    </span>
                    <span className="text-slate-400 font-mono text-[11px]">
                      {formatDate(selectedSession.facultyDecision.timestamp)}
                    </span>
                  </div>
                  <p className="text-slate-200">
                    Justification: &ldquo;{selectedSession.facultyDecision.justification || selectedSession.facultyDecision.reason || 'No written reason recorded.'}&rdquo;
                  </p>
                  <div className="flex justify-between items-center text-slate-400 text-[11px] pt-1 border-t border-slate-800">
                    <span>Evaluator: {selectedSession.facultyDecision.evaluatorId}</span>
                    {selectedSession.facultyDecision.penaltyPercentage !== undefined && (
                      <span>
                        Institutional Penalty: <strong className="text-amber-400">{selectedSession.facultyDecision.penaltyPercentage}%</strong>
                        {selectedSession.originalScore && (
                          <span className="ml-1 text-slate-500">
                            (Original: {selectedSession.originalScore.totalScore} → Authorized: {selectedSession.score?.totalScore})
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Final Rubric Scores (if completed) */}
              {(() => {
                const effScore = selectedSession.score || (
                  (selectedSession.currentPhase === 'COMPLETE' || selectedSession.endTime)
                    ? scoringService.calculateFinalScore(selectedSession)
                    : null
                );
                if (!effScore) return null;
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                        Final Rubric Assessment & Evidence
                      </h3>
                      {effScore.isProvisional && (
                        <span className="text-[11px] font-bold text-amber-400 bg-amber-950/80 px-2 py-0.5 rounded border border-amber-800">
                          Provisional Assessment (Interrupted Session)
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                      {[
                        { label: "Conceptual Understanding", weight: "30%", data: effScore.conceptualUnderstanding },
                        { label: "Depth & Reasoning", weight: "25%", data: effScore.depthAndReasoning },
                        { label: "Problem Solving", weight: "20%", data: effScore.problemSolving },
                        { label: "Practical Knowledge", weight: "15%", data: effScore.practicalKnowledge },
                        { label: "Communication", weight: "10%", data: effScore.communication },
                      ].map((rubric, idx) => (
                        <div key={idx} className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-between">
                          <div>
                            <div className="flex justify-between items-start mb-2">
                              <div>
                                <span className="text-xs font-semibold text-slate-200 block">{rubric.label}</span>
                                <span className="text-[10px] text-slate-400 font-mono">Weight: {rubric.weight}</span>
                              </div>
                              <span className="text-sm font-bold text-emerald-400 shrink-0 ml-1">{rubric.data.score} / 5</span>
                            </div>
                            <div className="space-y-2 mt-2">
                              {rubric.data.evidence.length === 0 ? (
                                <p className="text-[11px] text-slate-500 italic">No evidence recorded.</p>
                              ) : (
                                rubric.data.evidence.map((ev: ScoreEvidence, i: number) => (
                                  <div key={i} className="text-[11px] text-slate-300 border-l-2 border-slate-700 pl-2 py-0.5 space-y-0.5">
                                    {ev.turnNumber && (
                                      <div className="font-semibold text-blue-400 text-[10px]">
                                        Q{ev.turnNumber}: {(ev.question || '').slice(0, 45)}...
                                      </div>
                                    )}
                                    <div className="text-slate-300 leading-tight">
                                      {ev.reason}
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Modal Navigation Tabs */}
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
                <button
                  onClick={() => setActiveModalTab('TURNS')}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                    activeModalTab === 'TURNS'
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-slate-950 text-slate-400 hover:bg-slate-800 hover:text-white border border-slate-800'
                  }`}
                >
                  Turn-by-Turn Q&A ({selectedSession.turns.length})
                </button>
                <button
                  onClick={() => setActiveModalTab('INTEGRITY')}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition flex items-center gap-2 ${
                    activeModalTab === 'INTEGRITY'
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-slate-950 text-slate-400 hover:bg-slate-800 hover:text-white border border-slate-800'
                  }`}
                >
                  <span>🛡️ Academic Integrity Signals</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    selectedSession.integrityEvents && selectedSession.integrityEvents.length > 0
                      ? 'bg-amber-400/20 text-amber-300 border border-amber-500/30'
                      : 'bg-slate-800 text-slate-400'
                  }`}>
                    {selectedSession.integrityEvents?.length || 0}
                  </span>
                </button>
                <button
                  onClick={() => setActiveModalTab('TRANSCRIPT')}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                    activeModalTab === 'TRANSCRIPT'
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-slate-950 text-slate-400 hover:bg-slate-800 hover:text-white border border-slate-800'
                  }`}
                >
                  Full Transcript ({selectedSession.transcript?.length || 0})
                </button>
                <button
                  onClick={() => setActiveModalTab('PHASES')}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition flex items-center gap-2 ${
                    activeModalTab === 'PHASES'
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'bg-slate-950 text-slate-400 hover:bg-slate-800 hover:text-white border border-slate-800'
                  }`}
                >
                  <span>⏱️ 15-Min Timeline & Phases</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    selectedSession.isInterrupted
                      ? 'bg-rose-400/20 text-rose-300 border border-rose-500/30'
                      : (selectedSession.completedPhases?.length === 6)
                      ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  }`}>
                    {selectedSession.completedPhases?.length || 0}/6
                  </span>
                </button>
              </div>

              {/* TAB 1: Turn-by-Turn Question & Answer Audit Trail */}
              {activeModalTab === 'TURNS' && (
                <div className="space-y-4">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                    Turn-by-Turn Audit Trail ({selectedSession.turns.length} Questions)
                  </h3>

                  {selectedSession.turns.length === 0 ? (
                    <p className="text-xs text-slate-500 italic p-4 bg-slate-950 rounded-xl">
                      No questions answered yet.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {selectedSession.turns.map((turn: VivaTurn, index: number) => {
                        const evalData = turn.answer?.evaluation;
                        return (
                          <div
                            key={turn.id}
                            className="p-5 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
                          >
                            {/* Turn metadata header */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/60 pb-3 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-blue-400">Question {index + 1}</span>
                                <span className="text-slate-500">•</span>
                                <span className="px-2 py-0.5 rounded bg-indigo-950 border border-indigo-800 text-indigo-300 font-mono text-[10px] font-bold">
                                  {turn.phase || turn.question.phase || 'VIVA'}
                                </span>
                                {turn.isFollowUp || turn.question.isFollowUp ? (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-950 border border-purple-800 text-purple-300 text-[10px] font-semibold">
                                    FOLLOW-UP
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-950 border border-sky-800 text-sky-300 text-[10px] font-semibold">
                                    MAIN QUESTION
                                  </span>
                                )}
                                <span className="text-slate-500">•</span>
                                <span className="text-slate-400">{turn.question.topic}</span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 uppercase">
                                  {turn.question.difficulty}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                {turn.elapsedMs !== undefined && (
                                  <span className="text-amber-400/90 font-mono text-[11px] bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                                    ⏱️ {Math.floor(turn.elapsedMs / 60000)}m {Math.floor((turn.elapsedMs % 60000) / 1000)}s
                                  </span>
                                )}
                                <span className="text-slate-500 font-mono text-[11px]">
                                  {formatDate(turn.timestamp)}
                                </span>
                              </div>
                            </div>

                            {/* Depth Selection Rationale (if present) */}
                            {turn.depthSelectionReason && (
                              <div className="p-2.5 rounded-lg bg-indigo-950/40 border border-indigo-900/60 text-xs text-indigo-200">
                                <span className="font-semibold text-indigo-300 uppercase tracking-wide text-[10px] block">
                                  Depth Topic Selection Rationale:
                                </span>
                                {turn.depthSelectionReason}
                              </div>
                            )}

                            {/* Applied Problem Scenario (if present) */}
                            {turn.question.appliedProblem && (
                              <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-900/60 text-xs text-amber-200">
                                <span className="font-semibold text-amber-300 uppercase tracking-wide text-[10px] block">
                                  Applied Scenario / Debugging Problem:
                                </span>
                                <p className="mt-0.5 font-mono text-[11px] bg-slate-950/60 p-2 rounded border border-amber-900/40">{turn.question.appliedProblem.scenario}</p>
                                {turn.question.appliedProblem.expectedApproach && (
                                  <p className="text-[11px] text-amber-300/80 mt-1 italic">
                                    Expected reasoning: {turn.question.appliedProblem.expectedApproach}
                                  </p>
                                )}
                              </div>
                            )}

                            {/* Question Text */}
                            <div>
                              <p className="text-xs text-slate-500 uppercase tracking-wide">Question Asked:</p>
                              <p className="text-sm font-medium text-slate-100 mt-0.5">
                                {turn.question.text}
                              </p>
                            </div>

                            {/* Student Answer */}
                            <div>
                              <p className="text-xs text-slate-500 uppercase tracking-wide">Student Transcript:</p>
                              <div className="mt-1 p-3 rounded-lg bg-slate-900 border border-slate-800 text-sm text-blue-100 italic">
                                &quot;{turn.answer?.text || '—'}&quot;
                              </div>
                            </div>

                            {/* Evaluation & Scoring */}
                            {evalData && (
                              <div
                                className={`p-3.5 rounded-lg border text-xs space-y-2 ${
                                  evalData.disposition === 'SKIPPED'
                                    ? 'bg-slate-900 border-slate-700 text-slate-300'
                                    : evalData.relevance === 'OFF_TOPIC'
                                    ? 'bg-red-950/30 border-red-900/60 text-red-100'
                                    : evalData.level === 'STRONG'
                                    ? 'bg-emerald-950/30 border-emerald-900/60 text-emerald-100'
                                    : evalData.level === 'PARTIAL'
                                    ? 'bg-yellow-950/30 border-yellow-900/60 text-yellow-100'
                                    : 'bg-red-950/30 border-red-900/60 text-red-100'
                                }`}
                              >
                                <div className="flex items-center justify-between font-bold">
                                  <span
                                    className={
                                      evalData.disposition === 'SKIPPED'
                                        ? 'text-slate-400'
                                        : evalData.relevance === 'OFF_TOPIC'
                                        ? 'text-red-400'
                                        : evalData.level === 'STRONG'
                                        ? 'text-emerald-400'
                                        : evalData.level === 'PARTIAL'
                                        ? 'text-yellow-400'
                                        : 'text-red-400'
                                    }
                                  >
                                    [{evalData.disposition === 'SKIPPED' ? 'SKIPPED' : evalData.relevance === 'OFF_TOPIC' ? 'OFF TOPIC' : evalData.level}]
                                  </span>
                                  <span>Score: {evalData.score} / 5</span>
                                </div>

                                <p className="italic text-[11px] opacity-90">
                                  &quot;{evalData.reason}&quot;
                                </p>

                                {evalData.disposition !== 'SKIPPED' && evalData.relevance !== 'OFF_TOPIC' && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-800/40 text-[11px]">
                                    {evalData.matchedConcepts.length > 0 && (
                                      <div>
                                        <span className="font-semibold uppercase text-[10px] opacity-75 block mb-0.5">
                                          Covered Concepts:
                                        </span>
                                        {evalData.matchedConcepts.map((c, i) => (
                                          <div key={i} className="flex items-center gap-1 text-emerald-300">
                                            <span>✓</span> {c}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                    {evalData.missingConcepts.length > 0 && (
                                      <div>
                                        <span className="font-semibold uppercase text-[10px] opacity-75 block mb-0.5">
                                          Missing Points:
                                        </span>
                                        {evalData.missingConcepts.map((c, i) => (
                                          <div key={i} className="flex items-center gap-1 text-red-300 opacity-80">
                                            <span>○</span> {c}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Faculty Override Audit Box */}
                            {turn.facultyOverride && (
                              <div className="p-3.5 rounded-lg bg-blue-950/40 border border-blue-800/80 text-xs space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-blue-200">
                                  <span className="flex items-center gap-1.5">
                                    <span>⚖️ Faculty Review Override</span>
                                    <span className="text-[10px] font-normal text-slate-400 font-mono">
                                      by {turn.facultyOverride.evaluatorId} • {formatDate(turn.facultyOverride.timestamp)}
                                    </span>
                                  </span>
                                  {turn.facultyOverride.overrideScore !== undefined && (
                                    <span className="text-xs font-bold text-emerald-400 bg-emerald-950 px-2 py-0.5 rounded border border-emerald-800">
                                      Score Adjusted: {turn.facultyOverride.originalScore} → {turn.facultyOverride.overrideScore}/5
                                    </span>
                                  )}
                                </div>
                                {turn.facultyOverride.correctedTranscript && (
                                  <div className="text-[11px] text-slate-200 bg-slate-950/60 p-2 rounded border border-blue-900/40">
                                    <span className="text-blue-400 font-semibold block text-[10px] uppercase tracking-wide">
                                      Verified Faculty Transcript (Original Preserved):
                                    </span>
                                    &ldquo;{turn.facultyOverride.correctedTranscript}&rdquo;
                                  </div>
                                )}
                                <p className="text-[11px] text-slate-300 italic">
                                  <strong className="text-slate-400 not-italic">Justification:</strong> &ldquo;{turn.facultyOverride.overrideReason}&rdquo;
                                </p>
                              </div>
                            )}

                            {/* Faculty Turn Review Trigger */}
                            <div className="flex justify-end pt-1">
                              <button
                                onClick={() => {
                                  if (editingTurnId === turn.id) {
                                    setEditingTurnId(null);
                                  } else {
                                    setEditingTurnId(turn.id);
                                    setTurnCorrectedTranscript(turn.facultyOverride?.correctedTranscript || turn.answer?.text || '');
                                    setTurnOverrideScore(turn.facultyOverride?.overrideScore ?? turn.answer?.evaluation?.score ?? '');
                                    setTurnOverrideReason(turn.facultyOverride?.overrideReason || '');
                                    setTurnOverrideError(null);
                                  }
                                }}
                                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition"
                              >
                                {editingTurnId === turn.id ? '✕ Close Review' : '✏️ Faculty Review / Override'}
                              </button>
                            </div>

                            {/* Inline Faculty Review / Override Form */}
                            {editingTurnId === turn.id && (
                              <div className="mt-3 p-4 rounded-xl bg-slate-900 border border-blue-900/60 space-y-3">
                                <h4 className="text-xs font-bold uppercase tracking-wider text-blue-300">
                                  Faculty Audit & Correction: Question {index + 1}
                                </h4>
                                <p className="text-[11px] text-slate-400">
                                  Use this form to rectify speech recognition (ASR) uncertainty or override rubric scores. The original student transcript and original algorithm evaluation remain permanently preserved in the audit log.
                                </p>

                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wide mb-1">
                                    Corrected / Verified Transcript (Optional):
                                  </label>
                                  <textarea
                                    value={turnCorrectedTranscript}
                                    onChange={(e) => setTurnCorrectedTranscript(e.target.value)}
                                    rows={2}
                                    placeholder="Enter accurate student transcript if ASR misrecognized technical terms..."
                                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                                  />
                                  <p className="text-[10px] text-slate-500 mt-0.5">
                                    Original ASR: &ldquo;{turn.answer?.text || '—'}&rdquo; (permanently preserved)
                                  </p>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wide mb-1">
                                      Override Score (0 - 5):
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={5}
                                      value={turnOverrideScore}
                                      onChange={(e) => setTurnOverrideScore(e.target.value === '' ? '' : Number(e.target.value))}
                                      placeholder={`Original: ${turn.answer?.evaluation?.score ?? 0}`}
                                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wide mb-1">
                                      Faculty Evaluator:
                                    </label>
                                    <input
                                      type="text"
                                      value={evaluatorId}
                                      onChange={(e) => setEvaluatorId(e.target.value)}
                                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                                    />
                                  </div>
                                </div>

                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wide mb-1">
                                    Justification / Audit Reason (Required):
                                  </label>
                                  <input
                                    type="text"
                                    value={turnOverrideReason}
                                    onChange={(e) => setTurnOverrideReason(e.target.value)}
                                    placeholder="E.g., ASR transcribed 'third is a head'; student verbally answered 'thread is a light-weight process'..."
                                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                                  />
                                </div>

                                {turnOverrideError && (
                                  <p className="text-xs text-rose-400 font-medium">{turnOverrideError}</p>
                                )}

                                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                                  <button
                                    onClick={() => setEditingTurnId(null)}
                                    className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-400 hover:text-white"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    onClick={() => handleSaveTurnOverride(turn.id)}
                                    disabled={isSavingTurnOverride}
                                    className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                                  >
                                    {isSavingTurnOverride ? 'Saving Override...' : 'Save Audit Override'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: Academic Integrity Monitoring & Telemetry Review */}
              {activeModalTab === 'INTEGRITY' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-slate-950 border border-slate-800">
                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                        <span>Academic Integrity Monitoring Signals</span>
                        <span className="rounded-full bg-blue-500/10 text-blue-400 text-xs px-2 py-0.5 normal-case font-normal border border-blue-500/20">
                          Unified Policy
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                        Observational telemetry for faculty review. Tab switches, face absences, and device status are logged as telemetry, <span className="text-amber-300 font-medium">never</span> as automated proof of cheating, and never silently modify academic marks.
                      </p>
                    </div>
                    <button
                      onClick={() => setShowManualFlagModal(true)}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 shrink-0"
                    >
                      ➕ Add Manual Flag
                    </button>
                  </div>

                  {/* Unified Policy & Enforcement Summary */}
                  {(() => {
                    const policyEval = integrityPolicyService.evaluatePolicy(selectedSession);
                    return (
                      <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/60 pb-3">
                          <div>
                            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 block">
                              Unified Session Integrity Policy State
                            </span>
                            <div className="flex items-center gap-2 mt-1">
                              <span className={`px-2.5 py-0.5 rounded text-xs font-bold uppercase border ${
                                (selectedSession.enforcementStage || policyEval.stage) === 'TERMINATED'
                                  ? 'bg-rose-950 text-rose-300 border-rose-800'
                                  : (selectedSession.enforcementStage || policyEval.stage) === 'FLAGGED_FOR_REVIEW'
                                  ? 'bg-red-950 text-red-300 border-red-800'
                                  : (selectedSession.enforcementStage || policyEval.stage) === 'FINAL_WARNING'
                                  ? 'bg-rose-950 text-rose-300 border-rose-800'
                                  : (selectedSession.enforcementStage || policyEval.stage) === 'FIRST_WARNING'
                                  ? 'bg-amber-950 text-amber-300 border-amber-800'
                                  : 'bg-slate-900 text-slate-300 border-slate-700'
                              }`}>
                                Stage: {(selectedSession.enforcementStage || policyEval.stage).replace(/_/g, ' ')}
                              </span>
                              {(selectedSession.mandatoryReview || policyEval.mandatoryReview) && (
                                <span className="px-2.5 py-0.5 rounded text-xs font-bold bg-amber-950/80 border border-amber-700 text-amber-300">
                                  ⚠️ Mandatory Review Required
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="text-xs text-slate-400 block font-mono">
                              Total Distinct Incidents: <strong className="text-white text-sm">{selectedSession.incidentCount !== undefined ? selectedSession.incidentCount : policyEval.incidentCount}</strong>
                            </span>
                            <span className="text-[11px] text-slate-500">
                              (Deduplicated across combined categories)
                            </span>
                          </div>
                        </div>

                        {/* Breakdown by Category */}
                        <div>
                          <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                            Incident Counts by Category:
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                              <span className="text-slate-400 block text-[10px]">TAB_HIDDEN</span>
                              <span className="font-bold text-slate-200">{policyEval.countsByCategory.TAB_HIDDEN || 0}</span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                              <span className="text-slate-400 block text-[10px]">FACE_NOT_DETECTED</span>
                              <span className="font-bold text-slate-200">{policyEval.countsByCategory.FACE_NOT_DETECTED || 0}</span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                              <span className="text-slate-400 block text-[10px]">MULTIPLE_FACES</span>
                              <span className="font-bold text-slate-200">{policyEval.countsByCategory.MULTIPLE_FACES_DETECTED || 0}</span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800">
                              <span className="text-slate-400 block text-[10px]">WINDOW_BLUR</span>
                              <span className="font-bold text-slate-200">{policyEval.countsByCategory.WINDOW_BLUR || 0}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Device Availability & Recovery History Timeline */}
                  <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800/60 pb-2">
                      <h4 className="text-xs font-bold uppercase text-slate-200 tracking-wider flex items-center gap-2">
                        <span>📹 Camera & Microphone Availability History</span>
                        <span className="text-[10px] text-slate-500 font-mono normal-case">
                          ({selectedSession.deviceHistory?.length || 0} track events)
                        </span>
                      </h4>
                      {selectedSession.recoveryDeadline && (
                        <span className="text-[11px] text-rose-400 font-mono">
                          Recovery Deadline: {formatDate(selectedSession.recoveryDeadline)}
                        </span>
                      )}
                    </div>

                    {(!selectedSession.deviceHistory || selectedSession.deviceHistory.length === 0) ? (
                      <p className="text-xs text-slate-500 italic p-3 bg-slate-900/50 rounded-lg">
                        No camera or microphone disconnections reported. Both required devices remained available throughout the active viva.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {selectedSession.deviceHistory.map((devEvt) => (
                          <div
                            key={devEvt.id}
                            className={`p-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                              (devEvt.status === 'RESTORED' || devEvt.state === 'RESTORED' || devEvt.status === 'AVAILABLE' || devEvt.state === 'AVAILABLE')
                                ? 'bg-emerald-950/20 border-emerald-900/50 text-emerald-200'
                                : 'bg-rose-950/20 border-rose-900/50 text-rose-200'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-bold uppercase text-[11px] px-2 py-0.5 rounded bg-slate-900 border border-slate-800">
                                {devEvt.device === 'camera' ? '📷 Camera' : '🎙️ Mic'}
                              </span>
                              <span className="font-semibold text-slate-200">
                                {devEvt.status || devEvt.state}
                              </span>
                              {devEvt.reason && (
                                <span className="text-[10px] text-slate-400 bg-slate-900/80 px-1.5 py-0.5 rounded border border-slate-800 font-mono">
                                  {devEvt.reason}
                                </span>
                              )}
                              {devEvt.details && (
                                <span className="text-[11px] text-slate-400 italic">
                                  — {devEvt.details}
                                </span>
                              )}
                            </div>
                            <div className="text-right text-[11px] text-slate-400 font-mono">
                              <span>{formatDate(devEvt.timestamp)}</span>
                              {devEvt.recoveryCountdownSeconds !== undefined && (
                                <span className="ml-2 text-rose-300">
                                  (Remaining: {devEvt.recoveryCountdownSeconds}s)
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Session-Level Faculty Determination Panel */}
                  <div className="p-4 rounded-xl border border-blue-900/60 bg-blue-950/20 space-y-4">
                    <div className="flex items-center justify-between border-b border-blue-900/40 pb-2">
                      <h4 className="text-xs font-bold uppercase text-blue-300 tracking-wider flex items-center gap-2">
                        <span>⚖️ Authoritative Faculty Decision & Appeal Management</span>
                      </h4>
                      <span className="text-[10px] text-slate-400">
                        Institutional Governance Mode
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-slate-300 mb-1 font-semibold">Faculty Determination *</label>
                        <select
                          value={sessionDecisionType}
                          onChange={(e) => setSessionDecisionType(e.target.value as SessionFacultyDecision['type'])}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-white"
                        >
                          <option value="NO_PENALTY">NO PENALTY — Normal Clearance</option>
                          <option value="CONFIRMED_VIOLATION">CONFIRMED VIOLATION — Integrity Infraction</option>
                          <option value="DISMISSED_FALSE_POSITIVE">DISMISSED FALSE POSITIVE — Technical Glitch</option>
                          <option value="RESTART_REQUESTED">RESTART REQUESTED — Authorize Student Reset</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-slate-300 mb-1 font-semibold">Evaluator Identity *</label>
                        <input
                          type="text"
                          value={evaluatorId}
                          onChange={(e) => setEvaluatorId(e.target.value)}
                          placeholder="Prof. Name / Faculty ID"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs text-slate-300 mb-1 font-semibold">
                        Written Justification {sessionDecisionType === 'CONFIRMED_VIOLATION' && <span className="text-rose-400">*</span>}
                      </label>
                      <textarea
                        value={sessionJustification}
                        onChange={(e) => setSessionJustification(e.target.value)}
                        placeholder="Provide detailed academic rationale for this determination (audited)..."
                        rows={2}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs items-center">
                      <div>
                        <label className="block text-slate-300 mb-1 font-semibold">
                          Institutional Score Deduction (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={penaltyPercentage ?? ''}
                          onChange={(e) => {
                            const val = e.target.value === '' ? undefined : Number(e.target.value);
                            setPenaltyPercentage(val);
                          }}
                          placeholder="e.g. 10 (Optional penalty per institution policy)"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-white"
                        />
                      </div>

                      <div className="pt-5 text-right">
                        <button
                          onClick={handleSaveSessionDecision}
                          disabled={isSavingDecision}
                          className="rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-5 py-2.5 text-xs font-bold text-white transition cursor-pointer shadow-md"
                        >
                          {isSavingDecision ? 'Saving Determination...' : '💾 Save Authoritative Decision'}
                        </button>
                      </div>
                    </div>

                    {sessionDecisionError && (
                      <p className="text-xs text-rose-400 font-semibold">{sessionDecisionError}</p>
                    )}
                  </div>

                  {/* Manual Flag Input Panel */}
                  {showManualFlagModal && (
                    <div className="p-4 rounded-xl border border-blue-800/60 bg-blue-950/20 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold uppercase text-blue-300 tracking-wider">
                          Record Manual Faculty Observation
                        </h4>
                        <button
                          onClick={() => setShowManualFlagModal(false)}
                          className="text-xs text-slate-400 hover:text-white"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label className="block text-slate-400 mb-1">Signal Category</label>
                          <select
                            value={manualCategory}
                            onChange={(e) => setManualCategory(e.target.value as IntegrityCategory)}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-white"
                          >
                            <option value="MANUAL_FACULTY_FLAG">MANUAL_FACULTY_FLAG</option>
                            <option value="FACE_NOT_DETECTED">FACE_NOT_DETECTED</option>
                            <option value="MULTIPLE_FACES_DETECTED">MULTIPLE_FACES_DETECTED</option>
                            <option value="POSSIBLE_EXTERNAL_ASSISTANCE">POSSIBLE_EXTERNAL_ASSISTANCE</option>
                            <option value="MULTIPLE_SPEAKERS">MULTIPLE_SPEAKERS</option>
                            <option value="TAB_HIDDEN">TAB_HIDDEN</option>
                            <option value="WINDOW_BLUR">WINDOW_BLUR</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-400 mb-1">Severity Assessment</label>
                          <select
                            value={manualSeverity}
                            onChange={(e) => setManualSeverity(e.target.value as IntegritySeverity)}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-white"
                          >
                            <option value="LOW">LOW</option>
                            <option value="MEDIUM">MEDIUM</option>
                            <option value="HIGH">HIGH</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Observation Description *</label>
                        <input
                          type="text"
                          value={manualDesc}
                          onChange={(e) => setManualDesc(e.target.value)}
                          placeholder="e.g. Unusual response latency with background murmur..."
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Evidence / Observation Telemetry</label>
                        <textarea
                          value={manualEvidence}
                          onChange={(e) => setManualEvidence(e.target.value)}
                          placeholder="Specific turn numbers or audio details noted by faculty..."
                          rows={2}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-xs text-white"
                        />
                      </div>
                      {manualError && (
                        <p className="text-xs text-rose-400">{manualError}</p>
                      )}
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          onClick={() => setShowManualFlagModal(false)}
                          className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white bg-slate-900"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => handleCreateManualFlag(selectedSession.id)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500"
                        >
                          Save Manual Flag
                        </button>
                      </div>
                    </div>
                  )}

                  {/* List of Integrity Events */}
                  {(!selectedSession.integrityEvents || selectedSession.integrityEvents.length === 0) ? (
                    <div className="p-8 rounded-xl bg-slate-950 border border-slate-800 text-center text-slate-400 text-xs space-y-1">
                      <p className="text-slate-300 font-semibold text-sm">🛡️ Zero Integrity Signals Logged</p>
                      <p className="text-slate-500">The student maintained focused browser tab visibility throughout this viva session.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {selectedSession.integrityEvents.map((event: IntegrityEvent) => {
                        const isEditingThis = editingReviewEventId === event.id;
                        return (
                          <div
                            key={event.id}
                            className={`p-5 rounded-xl border transition ${
                              event.reviewed && event.facultyDecision === 'CONFIRMED_VIOLATION'
                                ? 'bg-rose-950/20 border-rose-900/60'
                                : event.reviewed && event.facultyDecision === 'NEEDS_FURTHER_REVIEW'
                                ? 'bg-amber-950/20 border-amber-900/60'
                                : event.reviewed
                                ? 'bg-emerald-950/20 border-emerald-900/60'
                                : 'bg-slate-950 border-slate-800'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/60 pb-3">
                              <div className="flex items-center gap-2">
                                <span className={`font-mono text-xs font-semibold px-2.5 py-1 rounded border ${
                                  event.category === 'TAB_HIDDEN'
                                    ? 'bg-blue-950 text-blue-300 border-blue-800'
                                    : event.category === 'WINDOW_BLUR'
                                    ? 'bg-purple-950 text-purple-300 border-purple-800'
                                    : event.category === 'MANUAL_FACULTY_FLAG'
                                    ? 'bg-pink-950 text-pink-300 border-pink-800'
                                    : 'bg-amber-950 text-amber-300 border-amber-800'
                                }`}>
                                  {event.category}
                                </span>

                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase border ${
                                  event.severity === 'HIGH'
                                    ? 'bg-rose-950 text-rose-400 border-rose-800'
                                    : event.severity === 'MEDIUM'
                                    ? 'bg-amber-950 text-amber-400 border-amber-800'
                                    : 'bg-slate-800 text-slate-300 border-slate-700'
                                }`}>
                                  {event.severity} SEVERITY
                                </span>

                                {event.reviewed ? (
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                    event.facultyDecision === 'CONFIRMED_VIOLATION'
                                      ? 'bg-rose-950 text-rose-300 border-rose-800'
                                      : event.facultyDecision === 'NEEDS_FURTHER_REVIEW'
                                      ? 'bg-amber-950 text-amber-300 border-amber-800'
                                      : 'bg-emerald-950 text-emerald-300 border-emerald-800'
                                  }`}>
                                    {event.facultyDecision === 'CONFIRMED_VIOLATION'
                                      ? 'VIOLATION'
                                      : event.facultyDecision === 'NEEDS_FURTHER_REVIEW'
                                      ? 'NEEDS REVIEW'
                                      : 'NO CONCERN'}
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800">
                                    PENDING REVIEW
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-3 text-xs text-slate-400 font-mono text-[11px]">
                                {event.durationMs !== undefined && (
                                  <span>
                                    Duration: <strong className="text-slate-200">{(event.durationMs / 1000).toFixed(1)}s</strong>
                                  </span>
                                )}
                                <span>{formatDate(event.timestamp)}</span>
                              </div>
                            </div>

                            <div className="mt-3 text-xs space-y-2">
                              <div>
                                <span className="text-slate-500 uppercase tracking-wider text-[10px] block font-semibold">
                                  Observed Activity:
                                </span>
                                <p className="text-slate-200 font-medium">{event.description}</p>
                              </div>
                              {event.evidence && (
                                <div>
                                  <span className="text-slate-500 uppercase tracking-wider text-[10px] block font-semibold">
                                    Evidence Details:
                                  </span>
                                  <p className="text-slate-300 font-mono text-[11px] bg-slate-900/80 p-2.5 rounded-lg border border-slate-800">
                                    {event.evidence}
                                  </p>
                                </div>
                              )}
                            </div>

                            {/* Recorded Faculty Review Card */}
                            {event.reviewed && (
                              <div className="mt-3 p-3 rounded-lg bg-slate-900/90 border border-slate-800 text-xs space-y-1.5">
                                <div className="flex items-center justify-between font-semibold">
                                  <span className="text-slate-300">
                                    Faculty Determination:
                                  </span>
                                  <span className={
                                    event.facultyDecision === 'CONFIRMED_VIOLATION'
                                      ? 'text-rose-400 font-bold'
                                      : event.facultyDecision === 'NEEDS_FURTHER_REVIEW'
                                      ? 'text-amber-400 font-bold'
                                      : 'text-emerald-400 font-bold'
                                  }>
                                    {event.facultyDecision === 'CONFIRMED_VIOLATION'
                                      ? 'Confirmed policy violation'
                                      : event.facultyDecision === 'NEEDS_FURTHER_REVIEW'
                                      ? 'Needs further review'
                                      : 'Reviewed — no concern'}
                                  </span>
                                </div>
                                {event.facultyReview?.reason && (
                                  <p className="text-slate-400 text-[11px] italic">
                                    Written Reason: &ldquo;{event.facultyReview.reason}&rdquo;
                                  </p>
                                )}
                                <div className="text-[10px] text-slate-500 pt-1 flex justify-between border-t border-slate-800/40">
                                  <span>Reviewer: {event.facultyReview?.reviewerId || 'Faculty Evaluator'}</span>
                                  <span>Recorded {formatDate(event.facultyReview?.timestamp)}</span>
                                </div>
                              </div>
                            )}

                            {/* Inline Review Edit Form */}
                            {isEditingThis ? (
                              <div className="mt-4 p-4 rounded-xl border border-blue-900/70 bg-blue-950/30 text-xs space-y-3">
                                <p className="font-bold text-blue-300 text-sm">Faculty Integrity Determination</p>
                                <div className="space-y-2">
                                  <label className="flex items-center gap-2.5 cursor-pointer text-slate-200">
                                    <input
                                      type="radio"
                                      name={`decision-${event.id}`}
                                      value="NO_CONCERN"
                                      checked={reviewDecision === 'NO_CONCERN'}
                                      onChange={() => setReviewDecision('NO_CONCERN')}
                                    />
                                    <span>Reviewed — no concern</span>
                                  </label>
                                  <label className="flex items-center gap-2.5 cursor-pointer text-slate-200">
                                    <input
                                      type="radio"
                                      name={`decision-${event.id}`}
                                      value="NEEDS_FURTHER_REVIEW"
                                      checked={reviewDecision === 'NEEDS_FURTHER_REVIEW'}
                                      onChange={() => setReviewDecision('NEEDS_FURTHER_REVIEW')}
                                    />
                                    <span>Needs further review</span>
                                  </label>
                                  <label className="flex items-center gap-2.5 cursor-pointer text-rose-300">
                                    <input
                                      type="radio"
                                      name={`decision-${event.id}`}
                                      value="CONFIRMED_VIOLATION"
                                      checked={reviewDecision === 'CONFIRMED_VIOLATION'}
                                      onChange={() => setReviewDecision('CONFIRMED_VIOLATION')}
                                    />
                                    <span className="font-semibold">
                                      Confirmed policy violation (Requires mandatory written reason)
                                    </span>
                                  </label>
                                </div>

                                <div>
                                  <label className="block text-[11px] text-slate-400 mb-1">
                                    Faculty Reason / Commentary {reviewDecision === 'CONFIRMED_VIOLATION' && <span className="text-rose-400">*</span>}:
                                  </label>
                                  <textarea
                                    value={reviewReason}
                                    onChange={(e) => setReviewReason(e.target.value)}
                                    placeholder={reviewDecision === 'CONFIRMED_VIOLATION' ? "Mandatory: Detailed justification for policy violation..." : "Optional faculty notes..."}
                                    rows={2}
                                    className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                                  />
                                </div>

                                {reviewError && (
                                  <p className="text-xs text-rose-400 font-semibold">{reviewError}</p>
                                )}

                                <div className="flex justify-end gap-2 pt-1">
                                  <button
                                    onClick={() => setEditingReviewEventId(null)}
                                    className="px-3.5 py-1.5 rounded-lg text-slate-400 hover:text-white bg-slate-900"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    onClick={() => handleSaveReview(selectedSession.id, event.id)}
                                    className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 font-semibold text-white"
                                  >
                                    Save Determination
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="mt-3 flex justify-end">
                                <button
                                  onClick={() => handleStartReview(event)}
                                  className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white"
                                >
                                  {event.reviewed ? '✏️ Update Decision' : '📝 Record Decision'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: Complete Dialogue Transcript */}
              {activeModalTab === 'TRANSCRIPT' && (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                    Full Dialogue Transcript ({selectedSession.transcript?.length || 0} Segments)
                  </h3>
                  {(!selectedSession.transcript || selectedSession.transcript.length === 0) ? (
                    <p className="text-xs text-slate-500 italic p-4 bg-slate-950 rounded-xl">
                      No dialogue recorded yet.
                    </p>
                  ) : (
                    <div className="max-h-[500px] overflow-y-auto space-y-2 p-4 bg-slate-950 border border-slate-800 rounded-xl text-xs">
                      {selectedSession.transcript.map((seg) => (
                        <div key={seg.id} className="flex gap-2">
                          <span className={`font-bold shrink-0 ${seg.speaker === 'AI' ? 'text-blue-400' : 'text-emerald-400'}`}>
                            [{seg.speaker}]:
                          </span>
                          <span className="text-slate-300 leading-relaxed">{seg.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: Phase Progression & Lifecycle */}
              {activeModalTab === 'PHASES' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                      15-Minute Viva Timeline & Phase Transitions
                    </h3>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      selectedSession.isInterrupted
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                        : (selectedSession.completedPhases?.length === 6)
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-yellow-500/20 text-yellow-300 border border-yellow-500/30'
                    }`}>
                      {selectedSession.isInterrupted ? 'INTERRUPTED' : (selectedSession.completedPhases?.length === 6 ? 'ALL 6 PHASES COMPLETED' : 'INCOMPLETE')}
                    </span>
                  </div>

                  {selectedSession.depthTopicSelection && (
                    <div className="p-4 rounded-xl bg-slate-900 border border-indigo-800/60 space-y-2 text-xs">
                      <div className="font-bold text-indigo-300 flex items-center gap-2">
                        <span>🎯 Adaptive Depth Phase Topic Selection</span>
                        <span className="px-2 py-0.5 rounded bg-indigo-950 border border-indigo-700 text-indigo-200 text-[10px]">
                          {selectedSession.depthTopicSelection.topic}
                        </span>
                      </div>
                      <p className="text-slate-300">
                        {selectedSession.depthTopicSelection.reason || selectedSession.depthTopicSelection.rationale}
                      </p>
                      {((selectedSession.depthTopicSelection.candidateScores && Object.keys(selectedSession.depthTopicSelection.candidateScores).length > 0) ||
                        (selectedSession.depthTopicSelection.scores && Object.keys(selectedSession.depthTopicSelection.scores).length > 0)) && (
                        <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2">
                          <span className="text-slate-400">Candidate Topic Scores:</span>
                          {Object.entries(selectedSession.depthTopicSelection.candidateScores || selectedSession.depthTopicSelection.scores || {}).map(([top, sc]: [string, unknown]) => {
                            const scObj = sc as { strongCount?: number; partialCount?: number; totalScore?: number } | null;
                            return (
                              <span key={top} className="px-2 py-0.5 rounded bg-slate-950 text-slate-300 border border-slate-800 font-mono text-[11px]">
                                {top}: {typeof sc === 'object' && sc !== null ? `${scObj?.strongCount ?? 0} strong / ${scObj?.partialCount ?? 0} partial (score: ${Number(scObj?.totalScore ?? 0).toFixed(1)})` : `score: ${Number(sc).toFixed(1)}/5`}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-3">
                    {selectedSession.phaseHistory && selectedSession.phaseHistory.length > 0 ? (
                      selectedSession.phaseHistory.map((ph, idx) => (
                        <div key={idx} className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                          <div className="flex items-center gap-3">
                            <span className="w-6 h-6 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center font-bold text-slate-400">
                              {idx + 1}
                            </span>
                            <div>
                              <span className="font-bold text-blue-400">{ph.phase}</span>
                              <p className="text-slate-400 text-[11px] mt-0.5">{ph.reason}</p>
                            </div>
                          </div>
                          <div className="text-right font-mono text-[11px] text-slate-400">
                            <div>+{Math.floor(ph.elapsedMs / 60000)}m {Math.floor((ph.elapsedMs % 60000) / 1000)}s</div>
                            <div className="text-slate-600">{formatDate(ph.enteredAt)}</div>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-500 italic p-4 bg-slate-950 rounded-xl">
                        Phase transition history not available for this session.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Footer */}
              <div className="flex justify-end pt-4 border-t border-slate-800">
                <button
                  onClick={() => setSelectedSession(null)}
                  className="rounded-xl bg-slate-800 px-6 py-2.5 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Close Inspection
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
