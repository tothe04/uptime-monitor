/**
 * Error message including its causes. fetch() only says "fetch failed"; the
 * reason (DNS, refused connection, TLS) is in the cause chain.
 */
export function describeError(err: unknown): string {
  const parts: string[] = [];
  let current = err;
  for (let depth = 0; current instanceof Error && depth < 5; depth++) {
    const { code } = current as NodeJS.ErrnoException;
    // The AggregateError of a multi-address connect has a code but no message.
    const text = current.message || (typeof code === 'string' ? code : current.name);
    if (!parts.includes(text)) parts.push(text);
    current = current.cause;
  }
  return (parts.join(': ') || String(err)).slice(0, 500);
}
