# VivaAI — Privacy, Security & Compliance Architecture

**Version:** 2.0 (Competition Edition)  
**Audit Date:** October 19, 2026  
**Compliance Targets:** FERPA (Family Educational Rights and Privacy Act), Indian DPDPA (Digital Personal Data Protection Act)  
**Security Status:** Audited & Verified (`test_security_production_secrets.ts`, `test_multi_client_persistence.ts`)

---

## 1. Zero-Video Storage Principle

Unlike traditional online proctoring solutions that stream and record hours of continuous webcam video to remote cloud servers, VivaAI enforces a strict **Zero-Video Storage Architecture**:

1. **Client-Side Edge Inference:**
   - Facial feature extraction runs locally in the student's browser via WebAssembly (`@mediapipe/face_detection`).
   - Video frames are captured directly from `navigator.mediaDevices.getUserMedia` into an HTML5 `<video>` element, processed in client memory, and discarded immediately.
2. **No Video Transcoding or Streaming:**
   - Raw video frames never leave the client device.
   - The backend server does not accept or persist video streams.

---

## 2. Integrity Event Snapshot Policy

To provide accountability without mass surveillance, image data is handled strictly under the following safeguards:

- **Incident-Gated Trigger:** Snapshots are captured **only** when a confirmed integrity incident occurs (e.g., persistent multiple faces or prolonged absence exceeding the 20-second grace period). Normal examination periods produce zero image captures.
- **Minimal Resolution & Compression:** Incident snapshots are downscaled to low resolution (320x240 grayscale JPEG) to provide verifiable audit evidence to faculty while minimizing biometric data footprint.
- **Audit Access Restriction:** Snapshots are accessible only via the authenticated Faculty Review Portal (`/faculty`), strictly protected against unauthorized public access.

---

## 3. Audio & Speech Data Handling

- **Real-Time Browser Speech Recognition:**
  - Speech-to-text is performed in real-time via the browser's native Web Speech API.
  - Raw audio waveforms are processed locally by the browser engine and discarded immediately.
  - Only text transcripts are submitted to the evaluation engine and persisted in the `transcripts` table.
- **No Acoustic Biometrics:** VivaAI does not create or store voiceprints, acoustic signatures, or emotional voice models.

---

## 4. Production Secret Handling & Environment Enforcement

Verified via `test_security_production_secrets.ts` (23 passing assertions):

1. **Production Refusal of Default or Missing Secrets:**
   - In production (`NODE_ENV=production`), the application strictly refuses to start or process requests if `STUDENT_TOKEN_SECRET` or `FACULTY_SECRET_KEY` are missing, empty, or set to development fallback demo keys (`faculty-evaluator-demo-key`, `viva-student-token-secret-2026`).
   - A `SECURITY FATAL` exception is thrown immediately, preventing accidental production deployment with insecure credentials.
2. **Development Fallbacks:**
   - In local development (`NODE_ENV=development`), predefined demo keys are permitted for seamless zero-configuration local developer testing.

---

## 5. Session Authorization & Cryptographic Token Boundaries

1. **HMAC-SHA256 Student Tokens:**
   - Upon session initialization, the server generates a cryptographically signed student token:
     $$\text{Token} = \text{sessionId} \,.\, \text{studentId} \,.\, \text{HMAC-SHA256}(\text{sessionId} + "." + \text{studentId}, \text{SECRET})$$
   - Subsequent student requests to `/api/sessions/[id]/turns` or `/api/sessions/[id]/device-status` must supply this token in the `x-student-token` header or `Authorization: Bearer` header.
2. **Cross-Session Access Control:**
   - If Student B presents a valid token for Session B, they cannot view, modify, or submit turns to Session A. The server strictly rejects cross-tenant requests with `403 Forbidden`.
3. **Timing-Safe Authentication Comparisons:**
   - Faculty secret keys and student tokens are compared using Node.js `crypto.timingSafeEqual` over fixed-length buffer hashes. This prevents side-channel timing attacks from inferring key characters.

---

## 6. Faculty Audit Records & Override Immutability

1. **Provisional AI Scoring:**
   - AI-generated scores are explicitly marked as provisional until reviewed or approved by an authorized faculty evaluator.
2. **Immutable Audit Trail:**
   - Faculty grade overrides, score adjustments, and justification notes are stored in `session.facultyDecision` with explicit timestamps and `evaluatorId`.
   - The student's original responses, AI concept matches, and original scores are preserved permanently alongside the faculty decision. Students cannot overwrite or wipe faculty audit records.
3. **Institutional Data Deletion:**
   - Supports compliant session purging (`DELETE /api/sessions/:id` and `DELETE /api/sessions`) strictly gated by faculty authentication.

---

## 7. Limitations of Local Demo Deployment

For competition evaluators and local demonstration environments:
- **Local SQLite Storage:** Session data is persisted in a local file (`data/viva.db`). Data is restricted to the local machine and not replicated across a cluster.
- **Single-Node Secret Scope:** In local demo mode, environment secrets are read from the running process environment. Production multi-node deployments should store secrets in a managed vault (e.g. AWS Secrets Manager, Google Secret Manager).
- **Network Boundaries:** Local demo runs on `http://localhost:3000`. Production environments must be fronted by HTTPS/TLS with HSTS to prevent credential sniffing on insecure networks.
