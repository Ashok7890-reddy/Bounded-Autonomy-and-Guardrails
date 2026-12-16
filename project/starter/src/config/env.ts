import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ReviewError, ErrorCodes } from '../utils/error-handler.js';

export type AuthMethod = 'anthropic-api' | 'bedrock';

export interface EnvConfig {
  model: string;
  projectRoot: string;
  authMethod: AuthMethod;
  githubToken: string | undefined;
}

/**
 * Validate the environment needed to run a review.
 *
 * Throws a ReviewError (code INVALID_CONFIG or MISSING_API_KEY) whose message
 * tells the user exactly what to set. Never includes secret values.
 */
export function validateEnvironment(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const problems: string[] = [];

  // Authentication: Anthropic API key (or auth token), or AWS Bedrock credentials.
  const hasApiKey = Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  const hasBedrock = Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY);
  let authMethod: AuthMethod | undefined;
  if (hasApiKey) {
    authMethod = 'anthropic-api';
  } else if (hasBedrock) {
    authMethod = 'bedrock';
    if (!env.AWS_REGION) problems.push('AWS_REGION must be set when using AWS Bedrock.');
  }
  if (!authMethod) {
    throw new ReviewError(
      [
        'No authentication configured. Set ONE of:',
        '  1. ANTHROPIC_API_KEY (Anthropic API), or',
        '  2. AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY + AWS_REGION (AWS Bedrock)',
        'In the Vocareum workspace these are already exported; check your shell environment.'
      ].join('\n'),
      ErrorCodes.MISSING_API_KEY
    );
  }

  // Model is required for both auth methods.
  if (!env.ANTHROPIC_MODEL) {
    problems.push(
      'ANTHROPIC_MODEL is required, e.g. ANTHROPIC_MODEL=claude-sonnet-4-5-20250929 ' +
      '(Bedrock: us.anthropic.claude-sonnet-4-5-20250929-v1:0).'
    );
  }

  // The project root must contain .claude/skills so the skills can be loaded.
  const projectRoot = env.PROJECT_ROOT ?? '';
  if (!projectRoot) {
    problems.push('PROJECT_ROOT is required: the absolute path to project/starter (the folder containing .claude/skills).');
  } else if (!existsSync(projectRoot) || !statSync(projectRoot).isDirectory()) {
    problems.push(`PROJECT_ROOT does not exist or is not a directory: ${projectRoot}`);
  } else if (!existsSync(join(projectRoot, '.claude', 'skills'))) {
    problems.push(`PROJECT_ROOT must contain .claude/skills/: ${projectRoot}`);
  }

  if (problems.length > 0) {
    throw new ReviewError(
      ['Invalid configuration. Fix the following in .env (or your shell):', ...problems.map(p => `  - ${p}`)].join('\n'),
      ErrorCodes.INVALID_CONFIG,
      { problemCount: problems.length }
    );
  }

  if (!env.GITHUB_TOKEN) {
    // Not fatal: public repositories work, but GitHub rate limits are much lower.
    console.warn('Warning: GITHUB_TOKEN is not set. Unauthenticated GitHub requests are heavily rate-limited.');
  }

  return {
    model: env.ANTHROPIC_MODEL!,
    projectRoot,
    authMethod,
    githubToken: env.GITHUB_TOKEN || undefined
  };
}
