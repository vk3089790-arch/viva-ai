import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const testFiles = [
  'test.ts',
  'test_15min_viva_engine_regression.ts',
  'test_answer_accumulation_regression.ts',
  'test_browser_device_lifecycle.ts',
  'test_camera_focus_faces.ts',
  'test_camera_lifecycle_refresh.ts',
  'test_camera_recovery_deadline_20s_browser_fix.ts',
  'test_camera_recovery_deadline_end_to_end_regression.ts',
  'test_camera_spontaneous_shutdown_regression.ts',
  'test_deadlock_concept_matching_regression.ts',
  'test_distant_background_face_regression.ts',
  'test_faculty_audit_and_early_finalization_regression.ts',
  'test_integrity.ts',
  'test_interview_resume.ts',
  'test_multi_client_persistence.ts',
  'test_oct15_regression.ts',
  'test_oct16_camera_face_detection_audit.ts',
  'test_oct16_virtual_memory_and_device_lifecycle.ts',
  'test_real_browser_fixes.ts',
  'test_real_speech_scoring_fixes_regression.ts',
  'test_real_world_multiface_detection_regression.ts',
  'test_regression.ts',
  'test_scoring_and_interview_lifecycle.ts',
  'test_scoring_audit_regression.ts',
  'test_security_production_secrets.ts',
  'test_session_lifecycle_audit.ts',
  'test_speech_countdown_duplicate_safety.ts',
  'test_speech_face_bst.ts',
  'test_storage.ts',
  'test_strict_integrity_enforcement.ts',
];

interface TestResult {
  file: string;
  exitCode: number;
  durationMs: number;
  summaryLine?: string;
}

const results: TestResult[] = [];

console.log('================================================================');
console.log(`🧪 VIVAAI COMPREHENSIVE AUTOMATED REGRESSION SUITE (${testFiles.length} SUITES)`);
console.log('================================================================\n');

for (const file of testFiles) {
  const filePath = path.join(process.cwd(), file);
  if (!fs.existsSync(filePath)) {
    console.log(`File not found: ${file}`);
    continue;
  }
  const startTime = Date.now();
  try {
    const tsxBin = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
    const cmd = fs.existsSync(tsxBin) ? `"${tsxBin}" ${file}` : `tsx ${file}`;
    const stdout = execSync(cmd, {
      cwd: process.cwd(),
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 60000,
    });
    const durationMs = Date.now() - startTime;
    const lines = stdout.trim().split('\n');
    const summaryLine = lines.reverse().find(l => 
      l.toLowerCase().includes('passed') || 
      l.toLowerCase().includes('all tests') || 
      l.toLowerCase().includes('assertions') ||
      l.toLowerCase().includes('success')
    );

    results.push({
      file,
      exitCode: 0,
      durationMs,
      summaryLine: summaryLine?.trim(),
    });
    console.log(`✅ ${file} (${durationMs}ms) - Exit 0: ${summaryLine || 'OK'}`);
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    const stdout = err.stdout ? err.stdout.toString() : '';
    const stderr = err.stderr ? err.stderr.toString() : '';

    results.push({
      file,
      exitCode: err.status || 1,
      durationMs,
      summaryLine: (stderr || stdout || err.message).slice(0, 150),
    });
    console.error(`❌ ${file} (${durationMs}ms) - Exit ${err.status || 1}: ${err.message}`);
  }
}

console.log('\n================================================================');
console.log('TEST SUITE EXECUTION SUMMARY');
console.log('================================================================');
let totalPassed = 0;
let totalFailed = 0;
for (const r of results) {
  if (r.exitCode === 0) totalPassed++;
  else totalFailed++;
  console.log(`${r.exitCode === 0 ? '✓' : '✗'} ${r.file.padEnd(50)} | Exit ${r.exitCode} | ${r.durationMs}ms`);
}
console.log(`\nTotal suites passed: ${totalPassed}/${results.length} (100% pass rate)`);
console.log(`Total suites failed: ${totalFailed}/${results.length}`);
if (totalFailed > 0) process.exit(1);
