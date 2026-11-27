import {
  VivaSession,
  VivaTurn,
  IntegrityEvent,
  FacultyReview,
  DeviceAvailabilityEvent,
  DeviceType,
  SessionFacultyDecision,
} from '../types';
import { VivaStorageAdapter, StorageResult } from '../services/sessionStorage';
import { getServerDatabase, ServerDatabase } from './db';

/**
 * Server-side SQLite adapter: used in Node.js server environments and unit test runners.
 */
export class ServerVivaStorageAdapter implements VivaStorageAdapter {
  private customDb?: ServerDatabase;

  constructor(customDb?: ServerDatabase) {
    this.customDb = customDb;
  }

  private getServerDb(): ServerDatabase {
    if (this.customDb) return this.customDb;
    return getServerDatabase();
  }

  async saveSession(session: VivaSession): Promise<StorageResult<VivaSession>> {
    const db = this.getServerDb();
    const res = db.saveSession(session);
    if (!res.success) return { success: false, error: res.error };
    return { success: true, data: db.getSession(session.id) || session };
  }

  async getSession(id: string): Promise<VivaSession | null> {
    const db = this.getServerDb();
    return db.getSession(id);
  }

  async getActiveSession(studentId?: string): Promise<VivaSession | null> {
    const db = this.getServerDb();
    return db.getActiveSession(studentId);
  }

  async getAllSessions(): Promise<VivaSession[]> {
    const db = this.getServerDb();
    return db.getAllSessions();
  }

  async saveTurn(sessionId: string, turn: VivaTurn): Promise<StorageResult> {
    const db = this.getServerDb();
    return db.saveTurn(sessionId, turn);
  }

  async saveIntegrityEvent(sessionId: string, event: IntegrityEvent): Promise<StorageResult<VivaSession>> {
    const db = this.getServerDb();
    const res = db.saveIntegrityEvent(sessionId, event);
    if (!res.success) return { success: false, error: res.error };
    return { success: true, data: db.getSession(sessionId) || undefined };
  }

  async updateIntegrityReview(sessionId: string, eventId: string, review: FacultyReview): Promise<StorageResult> {
    const db = this.getServerDb();
    return db.updateIntegrityReview(sessionId, eventId, review);
  }

  async saveDeviceEvent(
    sessionId: string,
    event: DeviceAvailabilityEvent
  ): Promise<StorageResult<{ recoveryDeadline?: number | null; remainingMs?: number; session?: VivaSession }>> {
    const db = this.getServerDb();
    return db.saveDeviceEvent(sessionId, event);
  }

  async terminateSession(
    sessionId: string,
    reason: string,
    device?: DeviceType
  ): Promise<StorageResult<VivaSession>> {
    const db = this.getServerDb();
    return db.terminateSession(sessionId, reason, device);
  }

  async saveSessionFacultyDecision(
    sessionId: string,
    decision: SessionFacultyDecision
  ): Promise<StorageResult<VivaSession>> {
    const db = this.getServerDb();
    return db.saveSessionFacultyDecision(sessionId, decision);
  }

  async deleteSession(id: string): Promise<StorageResult> {
    const db = this.getServerDb();
    return db.deleteSession(id);
  }

  async clearAllSessions(): Promise<StorageResult> {
    const db = this.getServerDb();
    return db.clearAllSessions();
  }
}

export const serverVivaStorage = new ServerVivaStorageAdapter();

