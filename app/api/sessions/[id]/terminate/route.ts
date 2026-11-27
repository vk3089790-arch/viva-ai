import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { authorizeSessionAccess } from '@/lib/server/auth';
import { DeviceType } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sessions/[id]/terminate
 * Authoritative session termination endpoint. Finalizes session state,
 * preserves all previously submitted answers, transcripts, and rubric assessments.
 */
export async function POST(req: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const auth = authorizeSessionAccess(req, id);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || 'Access denied' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      reason?: string;
      device?: DeviceType;
    };

    const reason = body.reason || 'Session terminated under enforcement policy.';
    const db = getServerDatabase();
    const res = db.terminateSession(id, reason, body.device);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to terminate session' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, data: res.data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
