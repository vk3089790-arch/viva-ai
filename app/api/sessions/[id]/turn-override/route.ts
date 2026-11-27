import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { verifyFacultyAuth } from '@/lib/server/auth';
import { TurnFacultyOverride } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sessions/[id]/turn-override
 * Record authoritative faculty transcript correction and/or score override for a specific turn.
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
    const body = (await req.json()) as {
      turnId: string;
      correctedTranscript?: string;
      overrideScore?: number;
      reason: string;
      evaluatorId?: string;
    };

    if (!body || !body.turnId || !body.reason) {
      return NextResponse.json(
        { success: false, error: 'Invalid turn override: turnId and reason are required' },
        { status: 400 }
      );
    }

    const overridePayload: TurnFacultyOverride = {
      correctedTranscript: body.correctedTranscript,
      overrideScore: typeof body.overrideScore === 'number' ? body.overrideScore : undefined,
      reason: body.reason,
      evaluatorId: body.evaluatorId || 'faculty-evaluator',
      timestamp: Date.now(),
    };

    const db = getServerDatabase();
    const res = db.saveTurnFacultyOverride(id, body.turnId, overridePayload);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to save turn override' },
        { status: res.error?.includes('not found') ? 404 : 500 }
      );
    }

    return NextResponse.json({ success: true, data: res.data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
