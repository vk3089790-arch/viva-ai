import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { authorizeSessionAccess } from '@/lib/server/auth';
import { IntegrityEvent } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sessions/[id]/integrity-events
 * Save or append an integrity event to the session.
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

    const event = (await req.json()) as IntegrityEvent;
    if (!event || !event.id) {
      return NextResponse.json(
        { success: false, error: 'Invalid integrity event data: missing ID' },
        { status: 400 }
      );
    }

    const db = getServerDatabase();
    const res = db.saveIntegrityEvent(id, event);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to save integrity event' },
        { status: 500 }
      );
    }

    const updated = db.getSession(id);
    return NextResponse.json({ success: true, session: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
