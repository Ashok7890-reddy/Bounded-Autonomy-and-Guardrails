/**
 * Command-line argument parsing and validation for the review CLI.
 * Kept separate from main.ts so it can be unit tested without starting a review.
 */

export const USAGE = 'Usage: npm run dev -- <owner> <repo> <pr-number>\n' +
  '  Example: npm run dev -- udacity cd14715-simple-todo-app 2';

export interface PullRequestTarget {
  owner: string;
  repo: string;
  prNumber: number;
}

/** Raised for bad command-line input. The message is safe to show to the user. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

// GitHub owner names: letters, digits and single hyphens, up to 39 characters, not starting with a hyphen.
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
// GitHub repository names: letters, digits, '.', '_' and '-'.
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

export function validateOwner(owner: string | undefined): string {
  if (!owner) throw new UsageError('Missing <owner>.');
  if (!OWNER_PATTERN.test(owner)) {
    throw new UsageError(`Invalid owner "${owner}". Use letters, digits and single hyphens (max 39 characters).`);
  }
  return owner;
}

export function validateRepo(repo: string | undefined): string {
  if (!repo) throw new UsageError('Missing <repo>.');
  if (repo === '.' || repo === '..' || !REPO_PATTERN.test(repo)) {
    throw new UsageError(`Invalid repo "${repo}". Use letters, digits, '.', '_' and '-'.`);
  }
  return repo;
}

export function validatePrNumber(value: string | undefined): number {
  if (value === undefined || value === '') throw new UsageError('Missing <pr-number>.');
  if (!/^\d+$/.test(value)) {
    throw new UsageError(`Invalid PR number "${value}". It must be a positive whole number.`);
  }
  const prNumber = Number(value);
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) {
    throw new UsageError(`Invalid PR number "${value}". It must be a positive whole number.`);
  }
  return prNumber;
}

/**
 * Parses <owner> <repo> <pr-number> from argv (without the node and script entries).
 * @throws UsageError when the arguments are missing or invalid
 */
export function parseCliArgs(args: readonly string[]): PullRequestTarget {
  if (args.length !== 3) {
    throw new UsageError(
      args.length < 3
        ? `Expected 3 arguments but got ${args.length}.`
        : `Expected 3 arguments but got ${args.length}. Extra arguments are not allowed.`
    );
  }
  const [owner, repo, pr] = args;
  return {
    owner: validateOwner(owner),
    repo: validateRepo(repo),
    prNumber: validatePrNumber(pr)
  };
}
