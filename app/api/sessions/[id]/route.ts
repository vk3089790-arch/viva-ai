import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import {
  authorizeSessionAccess,
  verifyFacultyAuth,
} from '@/lib/server/auth';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/sessions/[id]
 * Get session details. Permitted for the owning student or faculty.
 */
export async function GET(req: Request, context: RouteContext) {
  const { id } = await context.params;
  const auth = authorizeSessionAccess(req, id);
  if (!auth.authorized) {
    return NextResponse.json(
      { success: false, error: auth.error || 'Access denied' },
      { status: 403 }
    );
  }

  const db = getServerDatabase();
  const session = db.getSession(id);
  if (!session) {
    return NextResponse.json(
      { success: false, error: `Session not found: ${id}` },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, data: session });
}

/**
 * DELETE /api/sessions/[id]
 * Delete single session audit record. Strictly faculty-only.
 */
export async function DELETE(req: Request, context: RouteContext) {
  const facultyAuth = verifyFacultyAuth(req);
  if (!facultyAuth.authorized) {
    return NextResponse.json(
      { success: false, error: facultyAuth.error || 'Faculty access required' },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const db = getServerDatabase();
  const res = db.deleteSession(id);
  return NextResponse.json(res);
}
