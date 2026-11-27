import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { authorizeSessionAccess } from '@/lib/server/auth';
import { VivaTurn } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sessions/[id]/turns
 * Save or append an evaluated turn to the session.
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

    const turn = (await req.json()) as VivaTurn;
    if (!turn || !turn.id) {
      return NextResponse.json(
        { success: false, error: 'Invalid turn data: missing ID' },
        { status: 400 }
      );
    }

    const db = getServerDatabase();
    const res = db.saveTurn(id, turn);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to save turn' },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
