import {
  VivaSession,
  VivaTurn,
  IntegrityEvent,
  FacultyReview,
  DeviceAvailabilityEvent,
  DeviceType,
  SessionFacultyDecision,
} from '../types';

export interface StorageResult<T = void> {
  success: boolean;
  data?: T;
  error?: string;
  studentToken?: string;
}

/**
 * Storage adapter interface for Viva sessions.
 * Preserves the exact modular interface while routing through centralized
 * backend API in the browser, and direct SQLite/server database in server/test environments.
 */
export interface VivaStorageAdapter {
  saveSession(session: VivaSession): Promise<StorageResult<VivaSession>>;
  getSession(id: string): Promise<VivaSession | null>;
  getActiveSession(studentId?: string): Promise<VivaSession | null>;
  getAllSessions(): Promise<VivaSession[]>;
  saveTurn(sessionId: string, turn: VivaTurn): Promise<StorageResult>;
  saveIntegrityEvent(sessionId: string, event: IntegrityEvent): Promise<StorageResult<VivaSession>>;
  updateIntegrityReview(sessionId: string, eventId: string, review: FacultyReview): Promise<StorageResult>;
  saveDeviceEvent(
    sessionId: string,
    event: DeviceAvailabilityEvent
  ): Promise<StorageResult<{ recoveryDeadline?: number | null; remainingMs?: number; session?: VivaSession }>>;
  terminateSession(
    sessionId: string,
    reason: string,
    device?: DeviceType
  ): Promise<StorageResult<VivaSession>>;
  saveSessionFacultyDecision(
    sessionId: string,
    decision: SessionFacultyDecision
  ): Promise<StorageResult<VivaSession>>;
  deleteSession(id: string): Promise<StorageResult>;
  clearAllSessions(): Promise<StorageResult>;
}

const FACULTY_KEY_STORAGE = 'viva_faculty_auth_key';
const STUDENT_TOKEN_PREFIX = 'viva_student_token_';

export function setFacultyAuthKey(key: string): void {
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(FACULTY_KEY_STORAGE, key);
    } catch {
      // ignore
    }
  }
}

export function getFacultyAuthKey(): string | null {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.sessionStorage.getItem(FACULTY_KEY_STORAGE);
      if (stored) return stored;

      // Also check cookie
      const match = document.cookie.match(/viva_faculty_token=([^;]+)/);
      if (match && match[1]) {
        return decodeURIComponent(match[1]);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function clearFacultyAuthKey(): void {
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(FACULTY_KEY_STORAGE);
      document.cookie = 'viva_faculty_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:01 GMT;';
    } catch {
      // ignore
    }
  }
}

export function setStudentSessionToken(sessionId: string, token: string): void {
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(`${STUDENT_TOKEN_PREFIX}${sessionId}`, token);
    } catch {
      // ignore
    }
  }
}

export function getStudentSessionToken(sessionId: string): string | null {
  if (typeof window !== 'undefined') {
    try {
      return window.sessionStorage.getItem(`${STUDENT_TOKEN_PREFIX}${sessionId}`);
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Client-side HTTP adapter: communicates with Next.js centralized API routes.
 */
class HttpVivaStorageAdapter implements VivaStorageAdapter {
  private getHeaders(sessionId?: string): HeadersInit {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const facultyKey = getFacultyAuthKey();
    if (facultyKey) {
      headers['x-faculty-key'] = facultyKey;
    }

    if (sessionId) {
      const studentToken = getStudentSessionToken(sessionId);
      if (studentToken) {
        headers['x-student-token'] = studentToken;
      }
    }

    return headers;
  }

  async saveSession(session: VivaSession): Promise<StorageResult<VivaSession>> {
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: this.getHeaders(session.id),
        body: JSON.stringify(session),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }

      if (json.studentToken) {
        setStudentSessionToken(session.id, json.studentToken);
      }

      return {
        success: true,
        data: json.data || session,
        studentToken: json.studentToken,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error';
      return { success: false, error: msg };
    }
  }

  async getSession(id: string): Promise<VivaSession | null> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
        method: 'GET',
        headers: this.getHeaders(id),
      });

      if (!res.ok) return null;
      const json = await res.json().catch(() => ({}));
      return json.success ? json.data : null;
    } catch {
      return null;
    }
  }

  async getActiveSession(studentId?: string): Promise<VivaSession | null> {
    try {
      const url = studentId
        ? `/api/sessions/active?studentId=${encodeURIComponent(studentId)}`
        : '/api/sessions/active';

      const res = await fetch(url, {
        method: 'GET',
        headers: this.getHeaders(),
      });

      if (!res.ok) return null;
      const json = await res.json().catch(() => ({}));
      if (json.success && json.data) {
        if (json.studentToken && json.data.id) {
          setStudentSessionToken(json.data.id, json.studentToken);
        }
        return json.data;
      }
      return null;
    } catch {
      return null;
    }
  }

  async getAllSessions(): Promise<VivaSession[]> {
    try {
      const res = await fetch('/api/sessions', {
        method: 'GET',
        headers: this.getHeaders(),
      });

      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || `HTTP ${res.status}: Faculty access denied`);
      }

      const json = await res.json().catch(() => ({}));
      return json.success && Array.isArray(json.data) ? json.data : [];
    } catch (err) {
      console.error('[HttpVivaStorage] Error fetching all sessions:', err);
      throw err;
    }
  }

  async saveTurn(sessionId: string, turn: VivaTurn): Promise<StorageResult> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/turns`, {
        method: 'POST',
        headers: this.getHeaders(sessionId),
        body: JSON.stringify(turn),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error saving turn';
      return { success: false, error: msg };
    }
  }

  async saveIntegrityEvent(sessionId: string, event: IntegrityEvent): Promise<StorageResult<VivaSession>> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/integrity-events`, {
        method: 'POST',
        headers: this.getHeaders(sessionId),
        body: JSON.stringify(event),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true, data: json.session };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error saving integrity event';
      return { success: false, error: msg };
    }
  }

  async updateIntegrityReview(sessionId: string, eventId: string, review: FacultyReview): Promise<StorageResult> {
    try {
      const res = await fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/integrity-events/${encodeURIComponent(eventId)}/review`,
        {
          method: 'PATCH',
          headers: this.getHeaders(sessionId),
          body: JSON.stringify(review),
        }
      );

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error updating review';
      return { success: false, error: msg };
    }
  }

  async saveDeviceEvent(
    sessionId: string,
    event: DeviceAvailabilityEvent
  ): Promise<StorageResult<{ recoveryDeadline?: number | null; remainingMs?: number; session?: VivaSession }>> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/device-status`, {
        method: 'POST',
        headers: this.getHeaders(sessionId),
        body: JSON.stringify(event),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true, data: json.data };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error saving device event';
      return { success: false, error: msg };
    }
  }

  async terminateSession(
    sessionId: string,
    reason: string,
    device?: DeviceType
  ): Promise<StorageResult<VivaSession>> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/terminate`, {
        method: 'POST',
        headers: this.getHeaders(sessionId),
        body: JSON.stringify({ reason, device }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true, data: json.data };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error terminating session';
      return { success: false, error: msg };
    }
  }

  async saveSessionFacultyDecision(
    sessionId: string,
    decision: SessionFacultyDecision
  ): Promise<StorageResult<VivaSession>> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/faculty-decision`, {
        method: 'POST',
        headers: this.getHeaders(sessionId),
        body: JSON.stringify(decision),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true, data: json.data };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error saving faculty decision';
      return { success: false, error: msg };
    }
  }

  async deleteSession(id: string): Promise<StorageResult> {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: this.getHeaders(id),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error deleting session';
      return { success: false, error: msg };
    }
  }

  async clearAllSessions(): Promise<StorageResult> {
    try {
      const res = await fetch('/api/sessions', {
        method: 'DELETE',
        headers: this.getHeaders(),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        return { success: false, error: json.error || `HTTP ${res.status}` };
      }
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error clearing sessions';
      return { success: false, error: msg };
    }
  }
}

/**
 * Universal adapter that routes to HttpVivaStorageAdapter in browser runtime
 * and ServerVivaStorageAdapter in Node/test runtime without leaking node:sqlite into client bundle.
 */
class UniversalVivaStorageAdapter implements VivaStorageAdapter {
  private serverAdapter: VivaStorageAdapter | null = null;

  private getAdapter(): VivaStorageAdapter {
    if (
      typeof window !== 'undefined' &&
      window.location &&
      typeof window.location.protocol === 'string' &&
      window.location.protocol.startsWith('http') &&
      typeof process !== 'undefined' &&
      !process.env?.VIVA_DIRECT_DB
    ) {
      return new HttpVivaStorageAdapter();
    }
    if (typeof window !== 'undefined' && typeof process === 'undefined') {
      return new HttpVivaStorageAdapter();
    }

    if (!this.serverAdapter) {
      try {
        // Use indirect eval to prevent bundlers from statically tracing server modules into client bundle
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const nodeReq: any = eval('require');
        const mod = nodeReq('../server/sessionStorageServer');
        this.serverAdapter = new mod.ServerVivaStorageAdapter();
      } catch (err) {
        console.warn('[UniversalStorage] Server adapter not available, using HTTP adapter:', err);
        return new HttpVivaStorageAdapter();
      }
    }
    return this.serverAdapter || new HttpVivaStorageAdapter();
  }

  saveSession(session: VivaSession) {
    return this.getAdapter().saveSession(session);
  }
  getSession(id: string) {
    return this.getAdapter().getSession(id);
  }
  getActiveSession(studentId?: string) {
    return this.getAdapter().getActiveSession(studentId);
  }
  getAllSessions() {
    return this.getAdapter().getAllSessions();
  }
  saveTurn(sessionId: string, turn: VivaTurn) {
    return this.getAdapter().saveTurn(sessionId, turn);
  }
  saveIntegrityEvent(sessionId: string, event: IntegrityEvent) {
    return this.getAdapter().saveIntegrityEvent(sessionId, event);
  }
  updateIntegrityReview(sessionId: string, eventId: string, review: FacultyReview) {
    return this.getAdapter().updateIntegrityReview(sessionId, eventId, review);
  }
  saveDeviceEvent(sessionId: string, event: DeviceAvailabilityEvent) {
    return this.getAdapter().saveDeviceEvent(sessionId, event);
  }
  terminateSession(sessionId: string, reason: string, device?: DeviceType) {
    return this.getAdapter().terminateSession(sessionId, reason, device);
  }
  saveSessionFacultyDecision(sessionId: string, decision: SessionFacultyDecision) {
    return this.getAdapter().saveSessionFacultyDecision(sessionId, decision);
  }
  deleteSession(id: string) {
    return this.getAdapter().deleteSession(id);
  }
  clearAllSessions() {
    return this.getAdapter().clearAllSessions();
  }
}

export const vivaStorage: VivaStorageAdapter = new UniversalVivaStorageAdapter();
