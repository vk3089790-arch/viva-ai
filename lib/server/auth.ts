import crypto from 'node:crypto';

export function getFacultyKey(): string {
  const key = process.env.FACULTY_SECRET_KEY;
  if (process.env.NODE_ENV === 'production') {
    if (!key || key.trim() === '' || key === 'faculty-evaluator-demo-key') {
      throw new Error(
        'SECURITY FATAL: Insecure or missing FACULTY_SECRET_KEY in production. An explicit secret key is required.'
      );
    }
  }
  return key || 'faculty-evaluator-demo-key';
}

export function getStudentSecret(): string {
  const secret = process.env.STUDENT_TOKEN_SECRET;
  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret.trim() === '' || secret === 'viva-student-token-secret-2026') {
      throw new Error(
        'SECURITY FATAL: Insecure or missing STUDENT_TOKEN_SECRET in production. An explicit secret token is required.'
      );
    }
  }
  return secret || 'viva-student-token-secret-2026';
}

/**
 * Constant-time string comparison to prevent timing attacks.
 */
function safeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

/**
 * Direct check of a faculty secret key.
 */
export function verifyFacultyKey(key: string | null | undefined): boolean {
  if (!key) return false;
  return safeEqual(key, getFacultyKey());
}

/**
 * Verify whether an incoming HTTP request is authenticated as faculty.
 * Checks:
 * 1. Header: 'x-faculty-key'
 * 2. Header: 'Authorization: Bearer <key>'
 * 3. Cookie: 'viva_faculty_token=<key>'
 */
export function verifyFacultyAuth(req: Request): { authorized: boolean; error?: string } {
  const currentKey = getFacultyKey();

  // Check x-faculty-key header
  const headerKey = req.headers.get('x-faculty-key');
  if (headerKey && safeEqual(headerKey, currentKey)) {
    return { authorized: true };
  }

  // Check Bearer authorization header
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (safeEqual(bearer, currentKey)) {
      return { authorized: true };
    }
  }

  // Check cookie
  const cookieHeader = req.headers.get('cookie') || '';
  const match = cookieHeader.match(/viva_faculty_token=([^;]+)/);
  if (match && match[1]) {
    const cookieVal = decodeURIComponent(match[1]);
    if (safeEqual(cookieVal, currentKey)) {
      return { authorized: true };
    }
  }

  return { authorized: false, error: 'Unauthorized: Faculty access required. Please provide a valid faculty key.' };
}

/**
 * Generate a cryptographically signed HMAC token for a student session.
 * Format: sessionId.studentId.signature
 */
export function generateStudentToken(sessionId: string, studentId: string): string {
  const payload = `${sessionId}.${studentId}`;
  const sig = crypto.createHmac('sha256', getStudentSecret()).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

/**
 * Verify student token and extract sessionId + studentId.
 */
export function verifyStudentToken(token: string): { valid: boolean; sessionId?: string; studentId?: string } {
  if (!token || typeof token !== 'string') {
    return { valid: false };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false };
  }

  const [sessionId, studentId, sig] = parts;
  const payload = `${sessionId}.${studentId}`;
  const expectedSig = crypto.createHmac('sha256', getStudentSecret()).update(payload).digest('hex');

  if (!safeEqual(sig, expectedSig)) {
    return { valid: false };
  }

  return { valid: true, sessionId, studentId };
}

/**
 * Authorize access to a specific session.
 * - Allowed if requester is authorized faculty.
 * - Allowed if requester presents a valid student token matching the sessionId.
 * - Denied otherwise (prevents Student B from accessing Student A's session).
 */
export function authorizeSessionAccess(
  req: Request,
  targetSessionId: string
): { authorized: boolean; role?: 'FACULTY' | 'STUDENT'; studentId?: string; error?: string } {
  // 1. Faculty check
  const facultyRes = verifyFacultyAuth(req);
  if (facultyRes.authorized) {
    return { authorized: true, role: 'FACULTY' };
  }

  // 2. Student token check
  let studentToken: string | null = req.headers.get('x-student-token');
  if (!studentToken) {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      studentToken = authHeader.slice(7).trim();
    }
  }

  if (studentToken) {
    const tokenRes = verifyStudentToken(studentToken);
    if (tokenRes.valid && tokenRes.sessionId === targetSessionId) {
      return { authorized: true, role: 'STUDENT', studentId: tokenRes.studentId };
    }
  }

  return {
    authorized: false,
    error: 'Access denied: You do not have permission to view or modify this session.',
  };
}
