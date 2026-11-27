import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { generateStudentToken } from '@/lib/server/auth';

/**
 * GET /api/sessions/active?studentId=...
 * Retrieves the currently active unexpired session for a student.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const studentId = searchParams.get('studentId') || undefined;

  const db = getServerDatabase();
  const session = db.getActiveSession(studentId);

  if (!session) {
    return NextResponse.json({ success: true, data: null });
  }

  const studentToken = generateStudentToken(session.id, session.studentId);
  return NextResponse.json({
    success: true,
    data: session,
    studentToken,
  });
}
