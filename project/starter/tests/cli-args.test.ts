import { describe, it, expect } from 'vitest';
import { parseCliArgs, UsageError, validatePrNumber, validateOwner, validateRepo } from '../src/cli-args.js';

describe('parseCliArgs', () => {
  it('parses a valid owner, repo and PR number', () => {
    expect(parseCliArgs(['udacity', 'cd14715-simple-todo-app', '2'])).toEqual({
      owner: 'udacity',
      repo: 'cd14715-simple-todo-app',
      prNumber: 2
    });
  });

  it('rejects a missing argument with a usage error', () => {
    expect(() => parseCliArgs(['udacity', 'repo'])).toThrow(UsageError);
    expect(() => parseCliArgs([])).toThrow(/Expected 3 arguments/);
  });

  it('rejects extra arguments', () => {
    expect(() => parseCliArgs(['a', 'b', '1', 'extra'])).toThrow(/Extra arguments/);
  });
});

describe('PR number validation', () => {
  it.each(['0', '-1', '1.5', 'abc', '1e3', ' 2', ''])('rejects %j', value => {
    expect(() => validatePrNumber(value)).toThrow(UsageError);
  });

  it('accepts positive integers', () => {
    expect(validatePrNumber('1')).toBe(1);
    expect(validatePrNumber('123')).toBe(123);
  });

  it('rejects numbers beyond the safe integer range', () => {
    expect(() => validatePrNumber('9999999999999999999999')).toThrow(UsageError);
  });
});

describe('owner and repo validation', () => {
  it('rejects owners with path characters or a leading hyphen', () => {
    expect(() => validateOwner('../etc')).toThrow(UsageError);
    expect(() => validateOwner('-bad')).toThrow(UsageError);
    expect(() => validateOwner('octo/cat')).toThrow(UsageError);
  });

  it('accepts a normal owner', () => {
    expect(validateOwner('octocat')).toBe('octocat');
  });

  it('rejects "." and ".." as repo names', () => {
    expect(() => validateRepo('.')).toThrow(UsageError);
    expect(() => validateRepo('..')).toThrow(UsageError);
    expect(validateRepo('Hello-World')).toBe('Hello-World');
  });
});
