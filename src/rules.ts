// Pure decision logic, kept free of I/O so it can be unit tested.

export type IncidentAction = 'open' | 'resolve' | 'none';

export function evaluateCheck(
  ok: boolean,
  previousFailures: number,
  threshold: number,
  hasOpenIncident: boolean,
): { failures: number; action: IncidentAction } {
  if (ok) return { failures: 0, action: hasOpenIncident ? 'resolve' : 'none' };
  const failures = previousFailures + 1;
  return { failures, action: !hasOpenIncident && failures >= threshold ? 'open' : 'none' };
}

/** Exponential backoff after the n-th failed attempt; null means dead-letter. */
export function retryDelaySeconds(attempts: number, maxAttempts: number, baseSeconds: number): number | null {
  if (attempts >= maxAttempts) return null;
  return Math.min(baseSeconds * 2 ** (attempts - 1), 300);
}
