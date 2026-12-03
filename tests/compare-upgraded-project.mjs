import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [before, after] = await Promise.all(process.argv.slice(2).map(async file =>
  JSON.parse(await readFile(file, 'utf8'))));
assert.equal(before.name, 'suspension-upgrade-check');
assert.equal(before.config.springRate, 45000);
assert.equal(before.runs.length, 2);
assert.deepEqual(before.runs.map(run => run.name), ['A · 작은 리바운드 감쇠', 'B · 큰 리바운드 감쇠']);
assert.ok(before.runs.every(run => run.history.length > 1));

// Version 1.4.1 predates the lead-in and repeat controls. All other saved
// settings and the original IDs, timestamps, samples and metrics must survive.
const defaults = { roadLeadIn: 0, roadRepeatCount: 0 };
assert.equal(after.name, before.name);
assert.equal(after.schemaVersion, before.schemaVersion);
assert.equal(after.modelVersion, before.modelVersion);
assert.deepEqual(after.config, { ...defaults, ...before.config });
assert.equal(after.runs.length, before.runs.length);
for (const [index, original] of before.runs.entries()) {
  const restored = after.runs[index];
  const expected = { ...original, config: { ...defaults, ...original.config } };
  assert.deepEqual(restored, expected);
}
console.log(`Preserved the named project, spring setting and ${before.runs.length} A/B runs with ${before.runs.reduce((sum, run) => sum + run.history.length, 0)} samples.`);
