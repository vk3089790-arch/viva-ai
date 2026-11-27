import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { authorizeSessionAccess } from '@/lib/server/auth';
import { DeviceAvailabilityEvent } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sessions/[id]/device-status
 * Report camera or microphone availability changes, establish authoritative recovery deadline,
 * or record recovery outcomes.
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

    const event = (await req.json()) as DeviceAvailabilityEvent;
    if (!event || !event.device || !event.status) {
      return NextResponse.json(
        { success: false, error: 'Invalid device event payload' },
        { status: 400 }
      );
    }

    if (!event.id) {
      event.id = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }
    if (!event.timestamp) {
      event.timestamp = Date.now();
    }

    const db = getServerDatabase();
    const res = db.saveDeviceEvent(id, event);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to record device status' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, data: res.data });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
