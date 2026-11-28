/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

runTest('manifest_and_syntax_check', () => {
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  const filesToCheck = new Set([
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    manifest.action.default_popup,
  ]);
  for (const cs of manifest.content_scripts) {
    (cs.js || []).forEach((f) => filesToCheck.add(f));
    (cs.css || []).forEach((f) => filesToCheck.add(f));
  }
  for (const rel of filesToCheck) {
    const full = path.join(EXT_DIR, rel);
    assert.ok(fs.existsSync(full), `Missing manifest asset: ${rel}`);
    if (rel.endsWith('.js')) {
      execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
    }
  }
  execFileSync(process.execPath, ['--check', path.join(EXT_DIR, 'popup.js')], { stdio: 'pipe' });
});

runTest('settings_sanitization_and_v2_fields', () => {
  assert.deepEqual(M.parseRadiiString('50, 10, 20; 10, abc, -5'), [10, 20, 50]);
  const s = M.sanitizeSettings({
    pointSizeMultiplier: 99,
    cuboidBrightness: 5.0,
    cuboidStyle: 'neon',
    rangeRingGroundZOffset: -12,
    rangeRingRadii: [30, 10],
  });
  assert.equal(s.pointSizeMultiplier, 8);
  assert.equal(s.cuboidBrightness, 2.2);
  assert.equal(s.cuboidStyle, 'neon');
  assert.equal(s.rangeRingGroundZOffset, -5);
  assert.deepEqual(s.rangeRingRadii, [10, 30]);
  const fallback = M.sanitizeSettings({ cuboidStyle: 'invalid_style', cuboidBrightness: 0.1 });
  assert.equal(fallback.cuboidStyle, 'box');
  assert.equal(fallback.cuboidBrightness, 0.4);
});

runTest('host_dedup_classifier', () => {
  const hostAll = M.classifyHostAppearanceLabels([
    'Outlined borders',
    'Project selected cuboid only',
    'Show distance to ego',
    'Show range rings (10/20/30/50 m)',
    'Keyboard move / rotate (front view)',
  ]);
  assert.deepEqual(hostAll, {
    hasSelectedOnly: true,
    hasDistance: true,
    hasRangeRings: true,
    hasKeyboardNudge: true,
  });
});
