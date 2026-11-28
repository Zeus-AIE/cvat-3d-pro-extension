// Shared harness for the CVAT 3D Pro test suites (no deps: plain node:assert + vm sandboxes)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const EXT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const M = require(path.join(EXT_DIR, 'page', 'shared_math.js'));

const results = [];
const pendingTests = [];
function runTest(name, fn) {
  const p = Promise.resolve()
    .then(() => fn())
    .then(() => {
      results.push({ name, passed: true });
    })
    .catch((err) => {
      results.push({ name, passed: false, error: String(err && err.stack ? err.stack : err) });
    });
  pendingTests.push(p);
}

export { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest, results, pendingTests };
