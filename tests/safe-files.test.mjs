import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readInput, writeArtifact, copyInput, publishDirectory, stagingDirectory } from '../scripts/safe-files.mjs';

test('packaging reads reject file and directory symlinks before exposing outside bytes', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-input-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-input-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(outside, 'private.txt'), 'private fixture');
  try { fs.symlinkSync(outside, path.join(root, 'docs'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (error.code === 'EPERM') return t.skip('OS requires symlink privilege'); throw error; }
  assert.throws(() => readInput(root, path.join(root, 'docs', 'private.txt')), /Symlinks|canonical/);
  assert.throws(() => copyInput(root, path.join(root, 'docs'), path.join(root, 'copy')), /Symlinks|canonical/);
  assert.throws(() => writeArtifact(root, path.join(root, 'docs', 'private.txt'), 'changed'), /Symlinks|canonical/);
  assert.equal(fs.readFileSync(path.join(outside, 'private.txt'), 'utf8'), 'private fixture');
});

test('artifacts replace regular files atomically and directory publication keeps complete results', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-output-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, 'release', 'checksum');
  writeArtifact(root, target, 'first'); writeArtifact(root, target, 'second');
  assert.equal(readInput(root, target).toString(), 'second');
  const stage = stagingDirectory(root), source = path.join(stage, 'output');
  fs.mkdirSync(source); fs.writeFileSync(path.join(source, 'app'), 'new');
  const destination = path.join(root, 'release', 'windows');
  fs.mkdirSync(destination); fs.writeFileSync(path.join(destination, 'app'), 'old');
  if (process.platform === 'win32') {
    const rename = fs.renameSync;
    let locked = true;
    t.mock.method(fs, 'renameSync', (from, to) => {
      if (from === source && locked) {
        locked = false;
        throw Object.assign(new Error('Temporary sharing violation'), { code: 'EPERM' });
      }
      return rename(from, to);
    });
  }
  publishDirectory(root, source, destination);
  assert.equal(readInput(root, path.join(destination, 'app')).toString(), 'new');
});

test('signed packaging stops before any build when the approved publisher fingerprint is absent', () => {
  const env = { ...process.env };
  delete env.SUSPENSION_SIGNER_SHA256;
  const script = fileURLToPath(new URL('../scripts/desktop.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'package-signed'], { env, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Signed packaging requires Windows and SUSPENSION_SIGNER_SHA256/);
  assert.doesNotMatch(result.stdout, /building|Installer:/);
});
