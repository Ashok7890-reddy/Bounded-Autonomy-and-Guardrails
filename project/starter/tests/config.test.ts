import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateEnvironment } from '../src/config/env.js';
import { buildMcpServersConfig } from '../src/config/mcp.config.js';
import { ErrorCodes, ReviewError } from '../src/utils/error-handler.js';

function projectWithSkills(): string {
  const root = mkdtempSync(join(tmpdir(), 'review-root-'));
  mkdirSync(join(root, '.claude', 'skills'), { recursive: true });
  return root;
}

describe('validateEnvironment', () => {
  it('accepts an Anthropic API key with a model and project root', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = validateEnvironment({
      ANTHROPIC_API_KEY: 'test-key',
      ANTHROPIC_MODEL: 'claude-sonnet-4-5-20250929',
      PROJECT_ROOT: projectWithSkills(),
      GITHUB_TOKEN: 'test-token'
    });
    expect(config.authMethod).toBe('anthropic-api');
    expect(config.model).toBe('claude-sonnet-4-5-20250929');
    expect(config.githubToken).toBe('test-token');
  });

  it('fails with MISSING_API_KEY and lists both auth options when no credentials exist', () => {
    const error = captureError(() => validateEnvironment({
      ANTHROPIC_MODEL: 'm', PROJECT_ROOT: projectWithSkills()
    }));
    expect(error.code).toBe(ErrorCodes.MISSING_API_KEY);
    expect(error.message).toContain('ANTHROPIC_API_KEY');
    expect(error.message).toContain('AWS_REGION');
  });

  it('requires AWS_REGION when Bedrock credentials are used', () => {
    const error = captureError(() => validateEnvironment({
      AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', ANTHROPIC_MODEL: 'm', PROJECT_ROOT: projectWithSkills()
    }));
    expect(error.code).toBe(ErrorCodes.INVALID_CONFIG);
    expect(error.message).toContain('AWS_REGION');
  });

  it('requires ANTHROPIC_MODEL', () => {
    const error = captureError(() => validateEnvironment({ ANTHROPIC_API_KEY: 'k', PROJECT_ROOT: projectWithSkills() }));
    expect(error.message).toContain('ANTHROPIC_MODEL is required');
  });

  it('requires a PROJECT_ROOT that contains .claude/skills', () => {
    const missing = captureError(() => validateEnvironment({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'm' }));
    expect(missing.message).toContain('PROJECT_ROOT is required');

    const noSkills = captureError(() => validateEnvironment({
      ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'm', PROJECT_ROOT: mkdtempSync(join(tmpdir(), 'no-skills-'))
    }));
    expect(noSkills.message).toContain('.claude/skills');
  });

  it('never echoes the secret values in error messages', () => {
    const error = captureError(() => validateEnvironment({
      AWS_ACCESS_KEY_ID: 'AKIA-SECRET-VALUE', ANTHROPIC_MODEL: 'm', PROJECT_ROOT: projectWithSkills()
    }));
    expect(error.message).not.toContain('AKIA-SECRET-VALUE');
  });
});

describe('MCP server configuration', () => {
  it('defines GitHub and ESLint stdio servers started with npx', () => {
    const config = buildMcpServersConfig({ GITHUB_TOKEN: 'tok' });
    expect(config.github).toMatchObject({ type: 'stdio', command: 'npx' });
    expect(config.github.args).toContain('@modelcontextprotocol/server-github');
    expect(config.eslint).toMatchObject({ type: 'stdio', command: 'npx' });
    expect(config.eslint.args).toContain('@eslint/mcp@latest');
  });

  it('maps GITHUB_TOKEN to GITHUB_PERSONAL_ACCESS_TOKEN for the GitHub server', () => {
    expect(buildMcpServersConfig({ GITHUB_TOKEN: 'tok' }).github.env).toEqual({ GITHUB_PERSONAL_ACCESS_TOKEN: 'tok' });
    expect(buildMcpServersConfig({}).github.env).toEqual({ GITHUB_PERSONAL_ACCESS_TOKEN: '' });
  });
});

function captureError(fn: () => unknown): ReviewError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ReviewError) return error;
    throw error;
  }
  throw new Error('Expected a ReviewError');
}
