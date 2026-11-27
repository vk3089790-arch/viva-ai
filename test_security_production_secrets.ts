import {
  getFacultyKey,
  getStudentSecret,
  verifyFacultyKey,
  verifyFacultyAuth,
  generateStudentToken,
  verifyStudentToken,
  authorizeSessionAccess,
} from './lib/server/auth';

console.log('================================================================');
console.log('🔒 RUNNING PRODUCTION SECRET & AUTHORIZATION SECURITY REGRESSION');
console.log('================================================================\n');

let total = 0;
let passed = 0;

function assert(condition: boolean, desc: string) {
  total++;
  if (condition) {
    passed++;
    console.log(`✓ PASS [${total}]: ${desc}`);
  } else {
    console.error(`✗ FAIL [${total}]: ${desc}`);
    throw new Error(`Assertion failed: ${desc}`);
  }
}

// Save initial env state
const originalNodeEnv = process.env.NODE_ENV;
const originalFacultyKey = process.env.FACULTY_SECRET_KEY;
const originalStudentSecret = process.env.STUDENT_TOKEN_SECRET;

try {
  // ---------------------------------------------------------------------------
  // TEST 1: In Development, default fallback keys are permitted
  // ---------------------------------------------------------------------------
  console.log('--- TEST 1: Development Environment Fallbacks ---');
  process.env.NODE_ENV = 'development';
  delete process.env.FACULTY_SECRET_KEY;
  delete process.env.STUDENT_TOKEN_SECRET;

  assert(getFacultyKey() === 'faculty-evaluator-demo-key', 'Dev falls back to faculty-evaluator-demo-key');
  assert(getStudentSecret() === 'viva-student-token-secret-2026', 'Dev falls back to viva-student-token-secret-2026');

  // ---------------------------------------------------------------------------
  // TEST 2: In Production, missing or default FACULTY_SECRET_KEY is fatal
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 2: Production Refusal of Missing/Default Faculty Secrets ---');
  process.env.NODE_ENV = 'production';

  // Case 2a: Missing
  delete process.env.FACULTY_SECRET_KEY;
  let threw2a = false;
  try {
    getFacultyKey();
  } catch (err: any) {
    threw2a = true;
    assert(err.message.includes('SECURITY FATAL'), 'Throws SECURITY FATAL when FACULTY_SECRET_KEY is missing');
  }
  assert(threw2a, 'getFacultyKey() threw in production when missing');

  // Case 2b: Default demo string
  process.env.FACULTY_SECRET_KEY = 'faculty-evaluator-demo-key';
  let threw2b = false;
  try {
    getFacultyKey();
  } catch (err: any) {
    threw2b = true;
    assert(err.message.includes('Insecure or missing FACULTY_SECRET_KEY'), 'Throws when using demo key in production');
  }
  assert(threw2b, 'getFacultyKey() threw in production when set to demo string');

  // Case 2c: Empty whitespace string
  process.env.FACULTY_SECRET_KEY = '   ';
  let threw2c = false;
  try {
    getFacultyKey();
  } catch (err: any) {
    threw2c = true;
    assert(err.message.includes('SECURITY FATAL'), 'Throws on whitespace FACULTY_SECRET_KEY');
  }
  assert(threw2c, 'getFacultyKey() threw on whitespace key');

  // ---------------------------------------------------------------------------
  // TEST 3: In Production, missing or default STUDENT_TOKEN_SECRET is fatal
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 3: Production Refusal of Missing/Default Student Secrets ---');
  delete process.env.STUDENT_TOKEN_SECRET;
  let threw3a = false;
  try {
    getStudentSecret();
  } catch (err: any) {
    threw3a = true;
    assert(err.message.includes('SECURITY FATAL'), 'Throws SECURITY FATAL when STUDENT_TOKEN_SECRET is missing');
  }
  assert(threw3a, 'getStudentSecret() threw in production when missing');

  process.env.STUDENT_TOKEN_SECRET = 'viva-student-token-secret-2026';
  let threw3b = false;
  try {
    getStudentSecret();
  } catch (err: any) {
    threw3b = true;
    assert(err.message.includes('Insecure or missing STUDENT_TOKEN_SECRET'), 'Throws when using default student secret in prod');
  }
  assert(threw3b, 'getStudentSecret() threw in production when set to default string');

  // ---------------------------------------------------------------------------
  // TEST 4: Production succeeds with strong explicit secrets
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 4: Production Acceptance of Strong Explicit Secrets ---');
  const validFacultyKey = 'prod-faculty-key-e7c65d91823ab476f501c238';
  const validStudentSecret = 'prod-student-secret-99f84a11b6c039d2e1857ac3';

  process.env.FACULTY_SECRET_KEY = validFacultyKey;
  process.env.STUDENT_TOKEN_SECRET = validStudentSecret;

  assert(getFacultyKey() === validFacultyKey, 'Production accepts explicit strong faculty key');
  assert(getStudentSecret() === validStudentSecret, 'Production accepts explicit strong student secret');

  // ---------------------------------------------------------------------------
  // TEST 5: Cryptographic Token HMAC & Cross-Session Isolation
  // ---------------------------------------------------------------------------
  console.log('\n--- TEST 5: HMAC-SHA256 Token Signature & Cross-Tenant Barrier ---');
  const sessionIdA = 'session-prod-001';
  const studentIdA = 'student-alpha';
  const sessionIdB = 'session-prod-002';
  const studentIdB = 'student-beta';

  const tokenA = generateStudentToken(sessionIdA, studentIdA);
  const tokenB = generateStudentToken(sessionIdB, studentIdB);

  // Verification
  const verifyA = verifyStudentToken(tokenA);
  assert(verifyA.valid === true, 'Token A signature is valid');
  assert(verifyA.sessionId === sessionIdA, 'Token A binds to sessionIdA');
  assert(verifyA.studentId === studentIdA, 'Token A binds to studentIdA');

  // Tampered payload
  const tamperedSig = tokenA.slice(0, -6) + '000000';
  assert(verifyStudentToken(tamperedSig).valid === false, 'Tampered token signature is rejected');

  // Cross-tenant attempt: Student B tries to access Session A
  const reqStudentBOnSessionA = new Request(`http://localhost:3000/api/sessions/${sessionIdA}`, {
    headers: { 'x-student-token': tokenB },
  });
  const authCross = authorizeSessionAccess(reqStudentBOnSessionA, sessionIdA);
  assert(authCross.authorized === false, 'Cross-session student access is strictly rejected (403)');
  assert(authCross.role === undefined, 'Rejected role is undefined');

  // Faculty access with strong key
  const reqFaculty = new Request(`http://localhost:3000/api/sessions/${sessionIdA}`, {
    headers: { 'x-faculty-key': validFacultyKey },
  });
  const authFaculty = authorizeSessionAccess(reqFaculty, sessionIdA);
  assert(authFaculty.authorized === true, 'Faculty authorized with production secret');
  assert(authFaculty.role === 'FACULTY', 'Authorized role is FACULTY');

  // Unauthorized request (no headers)
  const reqUnauth = new Request(`http://localhost:3000/api/sessions/${sessionIdA}`);
  const authUnauth = authorizeSessionAccess(reqUnauth, sessionIdA);
  assert(authUnauth.authorized === false, 'Unauthenticated request is rejected');

  console.log('\n================================================================');
  console.log(`🎉 ALL ${passed}/${total} SECURITY & SECRET REGRESSION TESTS PASSED!`);
  console.log('================================================================');
} finally {
  // Restore original environment
  if (originalNodeEnv !== undefined) process.env.NODE_ENV = originalNodeEnv;
  else delete process.env.NODE_ENV;

  if (originalFacultyKey !== undefined) process.env.FACULTY_SECRET_KEY = originalFacultyKey;
  else delete process.env.FACULTY_SECRET_KEY;

  if (originalStudentSecret !== undefined) process.env.STUDENT_TOKEN_SECRET = originalStudentSecret;
  else delete process.env.STUDENT_TOKEN_SECRET;
}
