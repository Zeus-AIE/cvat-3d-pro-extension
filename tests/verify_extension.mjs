// Runs every suite in tests/suites/ and prints a JSON report (exit 1 on failure).
//   node tests/verify_extension.mjs            -> all suites
//   node tests/verify_extension.mjs ground     -> only suites whose file name contains "ground"
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { results, pendingTests, EXT_DIR } from './_harness.mjs';

const filter = process.argv[2] || '';
const suiteDir = path.join(EXT_DIR, 'tests', 'suites');
const files = fs.readdirSync(suiteDir).filter((f) => f.endsWith('.test.mjs') && f.includes(filter)).sort();
for (const f of files) {
  await import(pathToFileURL(path.join(suiteDir, f)).href);
}

await Promise.all(pendingTests);
const passed =results.filter((r) => r.passed).length;
const failed = results.filter((r) => !r.passed);
const report = {
  status: failed.length === 0 ? 'PASSED' : 'FAILED',
  total_tests: results.length,
  passed_tests: passed,
  failed_tests: failed.length,
  failures: failed.map((f) => ({ name: f.name, reason: f.error })),
};
console.log(JSON.stringify(report, null, 2));
if (failed.length > 0) {
  process.exit(1);
}
