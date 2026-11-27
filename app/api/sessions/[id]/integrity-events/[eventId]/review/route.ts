import { NextResponse } from 'next/server';
import { getServerDatabase } from '@/lib/server/db';
import { verifyFacultyAuth } from '@/lib/server/auth';
import { FacultyReview } from '@/lib/types';

interface RouteContext {
  params: Promise<{ id: string; eventId: string }>;
}

/**
 * PATCH /api/sessions/[id]/integrity-events/[eventId]/review
 * Record or update faculty review for an integrity event. Strictly faculty-only.
 */
export async function PATCH(req: Request, context: RouteContext) {
  try {
    const facultyAuth = verifyFacultyAuth(req);
    if (!facultyAuth.authorized) {
      return NextResponse.json(
        { success: false, error: facultyAuth.error || 'Faculty access required' },
        { status: 401 }
      );
    }

    const { id, eventId } = await context.params;
    const review = (await req.json()) as FacultyReview;

    if (!review || !review.decision) {
      return NextResponse.json(
        { success: false, error: 'Invalid review payload: missing decision' },
        { status: 400 }
      );
    }

    const db = getServerDatabase();
    const res = db.updateIntegrityReview(id, eventId, review);

    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to update review' },
        { status: res.error?.includes('not found') ? 404 : 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
