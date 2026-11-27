import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { verifyFacultyAuth } from '@/lib/server/auth';
import { SessionFacultyDecision } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sessions/[id]/faculty-decision
 * Record authoritative faculty determination for a session.
 * Strictly faculty-only.
 */
export async function POST(req: Request, context: RouteContext) {
  try {
    const facultyAuth = verifyFacultyAuth(req);
    if (!facultyAuth.authorized) {
      return NextResponse.json(
        { success: false, error: facultyAuth.error || 'Faculty access required' },
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const decision = (await req.json()) as SessionFacultyDecision;

    if (!decision || !decision.decision) {
      return NextResponse.json(
        { success: false, error: 'Invalid faculty decision payload' },
        { status: 400 }
      );
    }

    if (!decision.timestamp) {
      decision.timestamp = Date.now();
    }
    if (!decision.evaluatorId) {
      decision.evaluatorId = 'faculty-evaluator';
    }

    const db = getServerDatabase();
    const res = db.saveSessionFacultyDecision(id, decision);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to save faculty decision' },
        { status: res.error?.includes('not found') ? 404 : 500 }
      );
    }

    return NextResponse.json({ success: true, data: res.data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
