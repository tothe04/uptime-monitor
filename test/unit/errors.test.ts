import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeError } from '../../src/errors.ts';

test('includes the cause chain', () => {
  const err = new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND nowhere') });
  assert.equal(describeError(err), 'fetch failed: getaddrinfo ENOTFOUND nowhere');
});

test('falls back to the code of a cause without a message', () => {
  const cause = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });
  assert.equal(describeError(new TypeError('fetch failed', { cause })), 'fetch failed: ECONNREFUSED');
});

test('handles non-errors and limits the length', () => {
  assert.equal(describeError('boom'), 'boom');
  assert.equal(describeError(new Error('x'.repeat(1000))).length, 500);
});
