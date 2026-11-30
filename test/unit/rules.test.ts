import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateCheck, retryDelaySeconds } from '../../src/rules.ts';

test('opens an incident only when the threshold is reached', () => {
  assert.deepEqual(evaluateCheck(false, 1, 3, false), { failures: 2, action: 'none' });
  assert.deepEqual(evaluateCheck(false, 2, 3, false), { failures: 3, action: 'open' });
});

test('does not open a second incident', () => {
  assert.equal(evaluateCheck(false, 5, 3, true).action, 'none');
});

test('a success resets the counter and resolves an open incident', () => {
  assert.deepEqual(evaluateCheck(true, 4, 3, true), { failures: 0, action: 'resolve' });
  assert.deepEqual(evaluateCheck(true, 2, 3, false), { failures: 0, action: 'none' });
});

test('retries back off exponentially, are capped, then dead-letter', () => {
  assert.deepEqual([1, 2, 3].map((n) => retryDelaySeconds(n, 5, 5)), [5, 10, 20]);
  assert.equal(retryDelaySeconds(9, 20, 5), 300);
  assert.equal(retryDelaySeconds(5, 5, 5), null);
});
