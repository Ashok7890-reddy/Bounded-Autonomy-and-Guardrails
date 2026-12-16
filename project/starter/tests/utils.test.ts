import { describe, it, expect, vi, afterEach } from 'vitest';
import { withRetry, withTimeout, ReviewError, ErrorCodes, formatError } from '../src/utils/error-handler.js';
import { RateLimiter, withRateLimit } from '../src/utils/rate-limiter.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('withRetry', () => {
  it('returns the value when the first attempt succeeds', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    await expect(withRetry(fn, 3, 1)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries until success', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('boom 1'))
      .mockRejectedValueOnce(new Error('boom 2'))
      .mockResolvedValue('recovered');
    await expect(withRetry(fn, 3, 1)).resolves.toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('throws RETRY_EXHAUSTED after maxRetries retries', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('always fails'));
    const error = await withRetry(fn, 2, 1).catch(e => e);
    expect(error).toBeInstanceOf(ReviewError);
    expect((error as ReviewError).code).toBe(ErrorCodes.RETRY_EXHAUSTED);
    expect(error.message).toContain('always fails');
    expect(fn).toHaveBeenCalledTimes(3); // first attempt + 2 retries
  });

  it('waits longer between each attempt (exponential backoff)', async () => {
    vi.useFakeTimers();
    const fn = vi.fn().mockRejectedValue(new Error('x'));
    const done = withRetry(fn, 2, 100).catch(e => e);

    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100 + 100); // first delay: 100ms + up to 100ms jitter
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(200 + 100); // second delay doubles to 200ms + jitter
    expect(fn).toHaveBeenCalledTimes(3);
    await done;
  });
});

describe('withTimeout', () => {
  it('resolves when the work finishes in time', async () => {
    await expect(withTimeout(async () => 42, 1000)).resolves.toBe(42);
  });

  it('rejects with AGENT_TIMEOUT and includes timeoutMs when the work is too slow', async () => {
    const slow = () => new Promise<number>(resolve => setTimeout(() => resolve(1), 500));
    const error = await withTimeout(slow, 10, 'too slow').catch(e => e);
    expect(error).toBeInstanceOf(ReviewError);
    expect(error.code).toBe(ErrorCodes.AGENT_TIMEOUT);
    expect(error.message).toBe('too slow');
    expect(error.metadata).toEqual({ timeoutMs: 10 });
  });

  it('propagates errors from the wrapped work', async () => {
    await expect(withTimeout(async () => { throw new Error('inner'); }, 1000)).rejects.toThrow('inner');
  });
});

describe('formatError', () => {
  it('prefixes ReviewErrors with their code and never adds a stack trace', () => {
    const err = new ReviewError('bad things', ErrorCodes.INVALID_CONFIG);
    expect(formatError(err)).toBe('[INVALID_CONFIG] bad things');
    expect(formatError('plain')).toBe('plain');
  });
});

describe('RateLimiter', () => {
  it('reports available capacity from the configured limits', () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 7, maxTokensPerMinute: 5000, maxConcurrent: 2 });
    const status = limiter.getStatus();
    expect(status.availableRequests).toBe(7);
    expect(status.availableTokens).toBe(5000);
    expect(status.activeRequests).toBe(0);
  });

  it('canProceed is false when the token budget would be exceeded', async () => {
    const limiter = new RateLimiter({ maxTokensPerMinute: 1000, maxConcurrent: 5 });
    await limiter.acquire(800);
    expect(limiter.canProceed(100)).toBe(true);
    expect(limiter.canProceed(300)).toBe(false);
  });

  it('canProceed is false when maxConcurrent requests are active', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 1 });
    await limiter.acquire(1);
    expect(limiter.canProceed(1)).toBe(false);
    limiter.release();
    expect(limiter.canProceed(1)).toBe(true);
  });

  it('acquire waits for a free slot when maxConcurrent is reached', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 1 });
    await limiter.acquire(1);
    let secondAcquired = false;
    const second = limiter.acquire(1).then(() => { secondAcquired = true; });
    await new Promise(r => setTimeout(r, 20));
    expect(secondAcquired).toBe(false);
    limiter.release();
    await second;
    expect(secondAcquired).toBe(true);
  });

  it('acquire waits for the sliding window to free up (60 second window)', async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ maxRequestsPerMinute: 2, maxConcurrent: 5 });
    await limiter.acquire(1);
    await limiter.acquire(1);
    limiter.release();
    limiter.release();

    let thirdAcquired = false;
    const third = limiter.acquire(1).then(() => { thirdAcquired = true; });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(thirdAcquired).toBe(false);
    await vi.advanceTimersByTimeAsync(31_000);
    await third;
    expect(thirdAcquired).toBe(true);
  });

  it('pruneOldRecords drops entries older than 60 seconds', async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ maxRequestsPerMinute: 10 });
    await limiter.acquire(500);
    expect(limiter.getStatus().requestsInWindow).toBe(1);
    vi.setSystemTime(Date.now() + 61_000);
    expect(limiter.getStatus().requestsInWindow).toBe(0);
    expect(limiter.getStatus().tokensInWindow).toBe(0);
  });

  it('release() records the actual token count', async () => {
    const limiter = new RateLimiter({ maxTokensPerMinute: 10000 });
    await limiter.acquire(1000);
    limiter.release(250);
    expect(limiter.getStatus().tokensInWindow).toBe(250);
  });

  it('withRateLimit releases its slot even when the wrapped work fails', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 1 });
    await expect(withRateLimit(limiter, async () => { throw new Error('fail'); })).rejects.toThrow('fail');
    expect(limiter.getStatus().activeRequests).toBe(0);
    await expect(withRateLimit(limiter, async () => 'next')).resolves.toBe('next');
  });
});
