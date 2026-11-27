import { NextResponse } from 'next/server';
import { verifyFacultyAuth, getFacultyKey } from '@/lib/server/auth';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const key = body.key || body.facultyKey || '';

    // Create a mock request with the provided key to verify
    const testReq = new Request('http://localhost/api/auth/faculty', {
      headers: { 'x-faculty-key': key },
    });

    const check = verifyFacultyAuth(testReq);
    if (!check.authorized) {
      return NextResponse.json(
        { success: false, error: 'Invalid faculty key. Access denied.' },
        { status: 401 }
      );
    }

    const currentKey = getFacultyKey();

    const response = NextResponse.json({
      success: true,
      message: 'Faculty authenticated successfully.',
      token: currentKey,
    });

    // Set HTTP cookie for seamless browser navigation
    response.cookies.set('viva_faculty_token', currentKey, {
      path: '/',
      httpOnly: false, // Accessible to client JavaScript for header attachment
      sameSite: 'lax',
      maxAge: 60 * 60 * 24, // 24 hours
    });

    return response;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Authentication error';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
