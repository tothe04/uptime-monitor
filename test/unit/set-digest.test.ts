import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDigest, writeDigest } from '../../scripts/set-digest.ts';

const old = `sha256:${'a'.repeat(64)}`;
const next = `sha256:${'b'.repeat(64)}`;
const file = `images:\n  - name: app\n    # comment\n    digest: ${old}\npatches: []\n`;

test('reads and replaces the digest, leaving the rest of the file untouched', () => {
  assert.equal(readDigest(file), old);
  assert.equal(writeDigest(file, next), file.replace(old, next));
});

test('refuses a value that is not a digest', () => {
  assert.throws(() => writeDigest(file, 'latest'), /not an image digest/);
  assert.throws(() => writeDigest(file, `sha256:${'z'.repeat(64)}`), /not an image digest/);
});

test('fails when the file has no digest line', () => {
  assert.throws(() => readDigest('images: []\n'), /no image digest/);
});
