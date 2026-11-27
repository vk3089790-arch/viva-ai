import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import {
  verifyFacultyAuth,
  generateStudentToken,
  authorizeSessionAccess,
} from '@/lib/server/auth';
import { VivaSession } from '@/lib/types';

/**
 * GET /api/sessions
 * List all sessions for faculty review. Strictly faculty-only.
 */
export async function GET(req: Request) {
  const facultyAuth = verifyFacultyAuth(req);
  if (!facultyAuth.authorized) {
    return NextResponse.json(
      { success: false, error: facultyAuth.error || 'Faculty access required' },
      { status: 401 }
    );
  }

  const db = getServerDatabase();
  const sessions = db.getAllSessions();
  return NextResponse.json({ success: true, data: sessions });
}

/**
 * POST /api/sessions
 * Save or update a session.
 * - If creating a new session: issues student token.
 * - If updating an existing session: checks student token or faculty permission.
 */
export async function POST(req: Request) {
  try {
    const session = (await req.json()) as VivaSession;
    if (!session || !session.id) {
      return NextResponse.json(
        { success: false, error: 'Invalid session payload: missing ID' },
        { status: 400 }
      );
    }

    const db = getServerDatabase();
    const existing = db.getSession(session.id);

    // If session already exists, enforce authorization check
    if (existing) {
      const auth = authorizeSessionAccess(req, session.id);
      if (!auth.authorized) {
        return NextResponse.json(
          { success: false, error: auth.error || 'Access denied' },
          { status: 403 }
        );
      }
    }

    const saveRes = db.saveSession(session);
    if (!saveRes.success) {
      return NextResponse.json(
        { success: false, error: saveRes.error || 'Failed to save session' },
        { status: 500 }
      );
    }

    // Generate student token for authorization on subsequent requests
    const studentToken = generateStudentToken(session.id, session.studentId);
    const updated = db.getSession(session.id);

    return NextResponse.json({
      success: true,
      data: updated,
      studentToken,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

/**
 * DELETE /api/sessions
 * Clear all sessions (faculty only).
 */
export async function DELETE(req: Request) {
  const facultyAuth = verifyFacultyAuth(req);
  if (!facultyAuth.authorized) {
    return NextResponse.json(
      { success: false, error: facultyAuth.error || 'Faculty access required' },
      { status: 401 }
    );
  }

  const db = getServerDatabase();
  const res = db.clearAllSessions();
  return NextResponse.json(res);
}
