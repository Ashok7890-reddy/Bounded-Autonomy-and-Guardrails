import { describe, it, expect, vi } from 'vitest';
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { CodeReviewOrchestrator, finalizeReport, summarize, type QueryFn } from '../src/orchestrator.js';
import { ReviewReportSchema, type ReviewReport } from '../src/types/report-types.js';
import { ErrorCodes, ReviewError } from '../src/utils/error-handler.js';

/**
 * Tests for CodeReviewOrchestrator
 *
 * The SDK is replaced by a fake query function (queryFn), so these tests need no API key,
 * no MCP servers and no network. The live test at the bottom is skipped unless RUN_LIVE=1.
 */

const OWNER = 'udacity';
const REPO = 'cd14715-simple-todo-app';

function fileReview(file: string, score: number, critical = 0, failed = false) {
  return {
    file,
    codeQuality: {
      file,
      issues: Array.from({ length: critical }, (_, i) => ({
        line: i + 1,
        severity: 'critical',
        category: 'security',
        description: 'SQL built from user input',
        suggestion: 'Use parameterised queries'
      })),
      overallScore: score,
      summary: failed ? 'ANALYSIS FAILED: subagent returned invalid JSON' : 'Checked'
    },
    testCoverage: {
      file,
      hasTests: false,
      testFiles: [],
      untestedPaths: [{
        type: 'function',
        location: 'addTodo (line 3)',
        priority: 'high',
        reasoning: 'No tests',
        suggestedTest: "it('adds a todo', () => { expect(addTodo('x')).toBeTruthy(); });"
      }],
      coverageEstimate: 0,
      summary: 'No tests'
    },
    refactorings: {
      file,
      suggestions: [{
        type: 'rename',
        location: 'q (line 1)',
        impact: 'low',
        description: 'Rename q',
        before: 'const q = 1;',
        after: 'const query = 1;',
        benefits: 'Clearer'
      }],
      summary: 'One rename'
    }
  };
}

/** A structured output as the model would return it. Summary and metadata are placeholders. */
function structuredOutput(fileReviews = [fileReview('src/todo.ts', 40, 1)]) {
  return {
    pullRequest: { owner: OWNER, repo: REPO, number: 2 },
    fileReviews,
    summary: { totalFiles: 0, overallScore: 0, criticalIssues: 0, highPriorityTests: 0, refactoringOpportunities: 0 },
    recommendations: [{ priority: 'critical', category: 'security', description: 'Fix SQL injection', files: ['src/todo.ts'] }],
    metadata: { analyzedAt: 'placeholder', duration: 0, agentVersions: {} }
  };
}

function successRun(output: unknown): SDKMessage[] {
  return [
    {
      type: 'system', subtype: 'init',
      mcp_servers: [{ name: 'github', status: 'connected' }, { name: 'eslint', status: 'connected' }]
    },
    {
      type: 'assistant',
      message: { content: [
        { type: 'tool_use', name: 'Task', input: { subagent_type: 'code-quality-analyzer', description: 'review src/todo.ts' } },
        { type: 'tool_use', name: 'Skill', input: { skill: 'security-analysis' } },
        { type: 'tool_use', name: 'mcp__github__get_pull_request_files', input: {} }
      ] }
    },
    {
      type: 'result', subtype: 'success', is_error: false, structured_output: output,
      permission_denials: [], num_turns: 4, total_cost_usd: 0.01,
      usage: { input_tokens: 100, output_tokens: 50 }
    }
  ] as unknown as SDKMessage[];
}

function failedRun(subtype: string): SDKMessage[] {
  return [
    { type: 'result', subtype, is_error: true, permission_denials: [], num_turns: 100, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } }
  ] as unknown as SDKMessage[];
}

/** A fake SDK query function that replays the given messages and records the options it was called with. */
function fakeQuery(messages: SDKMessage[]) {
  const calls: Array<{ prompt: string; options?: Options }> = [];
  const queryFn: QueryFn = vi.fn(params => {
    calls.push(params);
    return (async function* () { for (const m of messages) yield m; })();
  });
  return { queryFn, calls };
}

describe('CodeReviewOrchestrator', () => {
  describe('Configuration', () => {
    it('should initialize with default options', () => {
      const orchestrator = new CodeReviewOrchestrator({ env: {} });
      expect(orchestrator).toBeInstanceOf(CodeReviewOrchestrator);
      expect(orchestrator.rateLimiter.getStatus().availableRequests).toBeGreaterThan(0);
    });

    it('should accept custom rate limit configuration', () => {
      const orchestrator = new CodeReviewOrchestrator({ env: {}, rateLimit: { maxRequestsPerMinute: 7 } });
      expect(orchestrator.rateLimiter.getStatus().availableRequests).toBe(7);
    });
  });

  describe('reviewPullRequest', () => {
    it('should fetch PR files from GitHub MCP', async () => {
      const { queryFn, calls } = fakeQuery(successRun(structuredOutput()));
      const orchestrator = new CodeReviewOrchestrator({ queryFn, env: {}, projectRoot: process.cwd() });
      await orchestrator.reviewPullRequest(OWNER, REPO, 2);

      const prompt = calls[0]!.prompt;
      expect(prompt).toContain(`${OWNER}/${REPO}#2`);
      expect(prompt).toContain('mcp__github__get_pull_request_files');
      expect(prompt).toContain('Step 1');
    });

    it('should spawn all 3 subagents in parallel', async () => {
      const { queryFn, calls } = fakeQuery(successRun(structuredOutput()));
      const orchestrator = new CodeReviewOrchestrator({ queryFn, env: {}, projectRoot: process.cwd() });
      await orchestrator.reviewPullRequest(OWNER, REPO, 2);

      const agents = calls[0]!.options!.agents!;
      expect(Object.keys(agents).sort()).toEqual(['code-quality-analyzer', 'refactoring-suggester', 'test-coverage-analyzer']);
      expect(calls[0]!.prompt).toContain('ONE message so the subagents run in parallel');

      const allowed = calls[0]!.options!.allowedTools!;
      expect(allowed).toEqual(expect.arrayContaining([
        'Task', 'Skill',
        'mcp__github__get_pull_request', 'mcp__github__get_pull_request_files', 'mcp__github__get_file_contents',
        'mcp__eslint__lint-files'
      ]));
      expect(calls[0]!.options!.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Write']));
      expect(calls[0]!.options!.settingSources).toEqual(['project']);
      expect(calls[0]!.options!.outputFormat?.type).toBe('json_schema');
    });

    it('should aggregate results into ReviewReport', async () => {
      const { queryFn } = fakeQuery(successRun(structuredOutput([
        fileReview('src/todo.ts', 40, 1),
        fileReview('src/premium.ts', 80, 0)
      ])));
      const orchestrator = new CodeReviewOrchestrator({ queryFn, env: {}, projectRoot: process.cwd() });
      const report = await orchestrator.reviewPullRequest(OWNER, REPO, 2);

      expect(report.pullRequest).toEqual({ owner: OWNER, repo: REPO, number: 2 });
      expect(report.fileReviews).toHaveLength(2);
      expect(report.summary).toEqual({
        totalFiles: 2,
        overallScore: 60,
        criticalIssues: 1,
        highPriorityTests: 2,
        refactoringOpportunities: 2
      });
      expect(report.metadata.agentVersions['orchestrator']).toBeDefined();
      expect(report.metadata.duration).toBeGreaterThanOrEqual(0);
    });

    it('should validate output with Zod schema', async () => {
      const bad = structuredOutput();
      (bad.fileReviews[0]!.codeQuality as { overallScore: number }).overallScore = 150;
      const { queryFn, calls } = fakeQuery(successRun(bad));
      const orchestrator = new CodeReviewOrchestrator({ queryFn, env: {}, projectRoot: process.cwd(), retryDelayMs: 1 });

      const error = await orchestrator.reviewPullRequest(OWNER, REPO, 2).catch(e => e);
      expect(error).toBeInstanceOf(ReviewError);
      expect(error.code).toBe(ErrorCodes.STRUCTURED_OUTPUT_FAILED);
      expect(error.message).toContain('overallScore');
      // Schema failures are deterministic, so the run is not repeated.
      expect(calls).toHaveLength(1);
    });

    it('still reports a failed subagent instead of dropping the file', async () => {
      const output = structuredOutput([
        fileReview('src/todo.ts', 0, 0, true),
        fileReview('src/premium.ts', 80, 0)
      ]);
      const { queryFn } = fakeQuery(successRun(output));
      const orchestrator = new CodeReviewOrchestrator({ queryFn, env: {}, projectRoot: process.cwd() });
      const report = await orchestrator.reviewPullRequest(OWNER, REPO, 2);

      const failed = report.fileReviews.find(r => r.file === 'src/todo.ts');
      expect(failed?.codeQuality.summary).toContain('ANALYSIS FAILED');
      // The failed analysis does not drag the overall score down.
      expect(report.summary.overallScore).toBe(80);
    });

    it('throws a clear AGENT_FAILED error when the run ends unsuccessfully', async () => {
      const { queryFn, calls } = fakeQuery(failedRun('error_max_turns'));
      const orchestrator = new CodeReviewOrchestrator({ queryFn, env: {}, projectRoot: process.cwd(), maxRetries: 1, retryDelayMs: 1 });

      const error = await orchestrator.reviewPullRequest(OWNER, REPO, 2).catch(e => e);
      expect(error).toBeInstanceOf(ReviewError);
      expect(error.code).toBe(ErrorCodes.RETRY_EXHAUSTED);
      expect(error.message).toContain('error_max_turns');
      expect(calls).toHaveLength(2); // one attempt plus one retry
    });

    it('times out a run that never finishes', async () => {
      const hang: QueryFn = () => (async function* () { await new Promise(() => {}); })();
      const orchestrator = new CodeReviewOrchestrator({ queryFn: hang, env: {}, projectRoot: process.cwd(), timeoutMs: 20, maxRetries: 0 });

      const error = await orchestrator.reviewPullRequest(OWNER, REPO, 2).catch(e => e);
      expect(error.message).toContain('timed out');
    });
  });

  describe('report finalisation', () => {
    it('finalizeReport returns a schema-valid report with computed summary', () => {
      const report = finalizeReport(structuredOutput(), OWNER, REPO, 2, 123);
      expect(ReviewReportSchema.safeParse(report).success).toBe(true);
      expect(report.metadata.duration).toBe(123);
    });

    it('summarize ignores failed analyses in the overall score', () => {
      const report = finalizeReport(
        structuredOutput([fileReview('a.ts', 0, 0, true), fileReview('b.ts', 100, 0)]),
        OWNER, REPO, 2, 1
      ) as ReviewReport;
      expect(summarize(report).overallScore).toBe(100);
    });
  });
});

describe('Integration', () => {
  // Real API and GitHub calls. Only run manually: RUN_LIVE=1 npm test -- orchestrator.test.ts
  const runLive = process.env.RUN_LIVE === '1';

  it.skipIf(!runLive)('should review a real small PR (octocat/Hello-World #1)', async () => {
    const orchestrator = new CodeReviewOrchestrator();
    const report = await orchestrator.reviewPullRequest('octocat', 'Hello-World', 1);

    expect(ReviewReportSchema.safeParse(report).success).toBe(true);
    expect(report.pullRequest).toEqual({ owner: 'octocat', repo: 'Hello-World', number: 1 });
    expect(report.summary.overallScore).toBeGreaterThanOrEqual(0);
    expect(report.summary.overallScore).toBeLessThanOrEqual(100);
  }, 15 * 60_000);
});
