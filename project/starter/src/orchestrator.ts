import {
  query as sdkQuery,
  type Options,
  type SDKMessage,
  type SDKResultMessage
} from '@anthropic-ai/claude-agent-sdk';
import { ReviewReportSchema, ReviewReportJSONSchema, type ReviewReport } from './types/report-types.js';
import { buildMcpServersConfig } from './config/mcp.config.js';
import { reviewAgents } from './agents/index.js';
import { buildOrchestratorPrompt } from './prompts/index.js';
import { ReviewError, ErrorCodes, withRetry, withTimeout, formatError } from './utils/error-handler.js';
import { RateLimiter, type RateLimiterConfig } from './utils/rate-limiter.js';
import { buildSdkEnv } from './utils/sdk-env.js';
import { logger, logReviewStart, logReviewComplete, logReviewError } from './utils/logger.js';

/** Version labels recorded in report metadata. Bump when a prompt or agent changes. */
export const AGENT_VERSIONS: Record<string, string> = {
  orchestrator: '1.0.0',
  'code-quality-analyzer': '1.0.0',
  'test-coverage-analyzer': '1.0.0',
  'refactoring-suggester': '1.0.0'
};

/** Signature of the SDK query function, injectable for tests. */
export type QueryFn = (params: { prompt: string; options?: Options }) => AsyncIterable<SDKMessage>;

/**
 * Orchestrator configuration options
 */
export interface OrchestratorOptions {
  /** Claude model id. Defaults to ANTHROPIC_MODEL. */
  model?: string;
  /** Working directory that contains .claude/skills. Defaults to PROJECT_ROOT, then cwd. */
  projectRoot?: string;
  /** Maximum number of PR files to review. Default 10. */
  maxFiles?: number;
  /** Maximum agent turns for one review run. Default 100. */
  maxTurns?: number;
  /** Timeout for one review run in milliseconds. Default 15 minutes. */
  timeoutMs?: number;
  /** Retries after a failed review run (total attempts = retries + 1). Default 1. */
  maxRetries?: number;
  /** Base backoff delay for retries in milliseconds. Default 2000. */
  retryDelayMs?: number;
  /** Rate limits applied to review runs. */
  rateLimit?: Partial<RateLimiterConfig>;
  /** Estimated tokens reserved per review run before the real count is known. */
  estimatedTokensPerRun?: number;
  /** Environment passed to the SDK child process. Default buildSdkEnv(). */
  env?: Record<string, string>;
  /** SDK query function. Defaults to the Claude Agent SDK. Override in tests. */
  queryFn?: QueryFn;
}

/** Subagent and tool activity observed while a run streams. Used for logs and checks. */
export interface RunActivity {
  subagentsSpawned: Record<string, number>;
  skillsInvoked: Record<string, number>;
  mcpToolCalls: number;
  connectedMcpServers: Record<string, string>;
  permissionDenials: number;
}

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const READ_ONLY_TOOLS_DISALLOWED = ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch'];

/**
 * Main Code Review Orchestrator
 * Coordinates subagents to analyze pull requests and generate comprehensive reports
 */
export class CodeReviewOrchestrator {
  private readonly model: string;
  private readonly projectRoot: string;
  private readonly maxFiles: number;
  private readonly maxTurns: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly estimatedTokensPerRun: number;
  private readonly env: Record<string, string>;
  private readonly queryFn: QueryFn;
  readonly rateLimiter: RateLimiter;

  constructor(options: OrchestratorOptions = {}) {
    this.model = options.model ?? process.env.ANTHROPIC_MODEL ?? '';
    this.projectRoot = options.projectRoot ?? process.env.PROJECT_ROOT ?? process.cwd();
    this.maxFiles = options.maxFiles ?? 10;
    this.maxTurns = options.maxTurns ?? 100;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? 1;
    this.retryDelayMs = options.retryDelayMs ?? 2000;
    this.estimatedTokensPerRun = options.estimatedTokensPerRun ?? 20000;
    this.env = options.env ?? buildSdkEnv();
    this.queryFn = options.queryFn ?? (sdkQuery as QueryFn);
    this.rateLimiter = new RateLimiter(options.rateLimit);
  }

  /**
   * Review a pull request using parallel subagent analysis
   * @param owner - Repository owner
   * @param repo - Repository name
   * @param prNumber - Pull request number
   * @returns Complete review report
   * @throws ReviewError with a clear code and message when the review cannot be completed
   */
  async reviewPullRequest(
    owner: string,
    repo: string,
    prNumber: number
  ): Promise<ReviewReport> {
    const started = Date.now();
    const label = `${owner}/${repo}#${prNumber}`;
    logReviewStart(owner, repo, prNumber);

    try {
      const prompt = buildOrchestratorPrompt(owner, repo, prNumber, this.maxFiles);
      const run = await withRetry(
        () => this.runWithLimits(prompt, label),
        this.maxRetries,
        this.retryDelayMs
      );
      const report = finalizeReport(run.output, owner, repo, prNumber, Date.now() - started);
      logReviewComplete(owner, repo, prNumber, report.summary.overallScore, report.metadata.duration);
      return report;
    } catch (error) {
      logReviewError(owner, repo, prNumber, error instanceof Error ? error : new Error(formatError(error)));
      throw error;
    }
  }

  /** One rate-limited, time-limited review run. */
  private async runWithLimits(prompt: string, label: string): Promise<{ output: unknown; activity: RunActivity }> {
    await this.rateLimiter.acquire(this.estimatedTokensPerRun);
    let actualTokens: number | undefined;
    try {
      const run = await withTimeout(
        () => this.runQuery(prompt),
        this.timeoutMs,
        `Review of ${label} timed out after ${this.timeoutMs} ms`
      );
      actualTokens = run.tokens;
      return { output: run.output, activity: run.activity };
    } finally {
      this.rateLimiter.release(actualTokens);
    }
  }

  /** Streams one SDK query and returns the structured output of its result message. */
  private async runQuery(prompt: string): Promise<{ output: unknown; activity: RunActivity; tokens: number }> {
    const stream = this.queryFn({ prompt, options: this.buildQueryOptions() });
    const activity = emptyActivity();
    let result: SDKResultMessage | undefined;

    for await (const message of stream) {
      recordActivity(message, activity);
      if (message.type === 'result') result = message;
    }

    if (!result) {
      throw new ReviewError('The review run ended without a result message', ErrorCodes.AGENT_FAILED);
    }
    if (result.subtype !== 'success' || result.is_error) {
      throw new ReviewError(
        `The review run ended with "${result.subtype}". Check logs/error.log for details.`,
        ErrorCodes.AGENT_FAILED,
        { subtype: result.subtype }
      );
    }
    if (result.structured_output === undefined) {
      throw new ReviewError('The orchestrator returned no structured output', ErrorCodes.STRUCTURED_OUTPUT_FAILED);
    }

    activity.permissionDenials = result.permission_denials.length;
    if (activity.permissionDenials > 0) {
      logger.warn('Some tool calls were denied by permissions', { count: activity.permissionDenials });
    }
    logger.info('Review run finished', {
      subagentsSpawned: activity.subagentsSpawned,
      skillsInvoked: activity.skillsInvoked,
      mcpToolCalls: activity.mcpToolCalls,
      connectedMcpServers: activity.connectedMcpServers,
      turns: result.num_turns,
      costUsd: result.total_cost_usd
    });

    const tokens = result.usage.input_tokens + result.usage.output_tokens;
    return { output: result.structured_output, activity, tokens };
  }

  private buildQueryOptions(): Options {
    return {
      model: this.model,
      cwd: this.projectRoot,
      // Loads .claude/skills from the project so the Skill tool can find them.
      settingSources: ['project'],
      agents: reviewAgents,
      allowedTools: [
        'Task',
        'Skill',
        'mcp__github__get_pull_request',
        'mcp__github__get_pull_request_files',
        'mcp__github__get_file_contents',
        'mcp__eslint__lint-files'
      ],
      // Anything not listed is denied, so the review cannot write files or run shell commands.
      disallowedTools: READ_ONLY_TOOLS_DISALLOWED,
      mcpServers: buildMcpServersConfig(process.env),
      outputFormat: { type: 'json_schema', schema: ReviewReportJSONSchema },
      maxTurns: this.maxTurns,
      env: this.env
    };
  }
}

function emptyActivity(): RunActivity {
  return {
    subagentsSpawned: {},
    skillsInvoked: {},
    mcpToolCalls: 0,
    connectedMcpServers: {},
    permissionDenials: 0
  };
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Records subagent spawns, skill calls and MCP server status from one streamed message. */
function recordActivity(message: SDKMessage, activity: RunActivity): void {
  if (message.type === 'system' && message.subtype === 'init') {
    for (const server of message.mcp_servers) {
      activity.connectedMcpServers[server.name] = server.status;
    }
    logger.info('Agent session initialized', { mcpServers: activity.connectedMcpServers });
    return;
  }

  if (message.type !== 'assistant') return;
  for (const block of message.message.content) {
    if (block.type !== 'tool_use') continue;
    const input = (block.input ?? {}) as Record<string, unknown>;

    if (block.name === 'Task') {
      const agent = String(input.subagent_type ?? 'unknown');
      increment(activity.subagentsSpawned, agent);
      logger.info('Subagent spawned', { agent, description: input.description });
    } else if (block.name === 'Skill') {
      const skill = String(input.skill ?? 'unknown');
      increment(activity.skillsInvoked, skill);
      logger.info('Skill invoked', { skill });
    } else if (block.name.startsWith('mcp__')) {
      activity.mcpToolCalls++;
      logger.debug('MCP tool called', { tool: block.name });
    }
  }
}

/**
 * Validates the orchestrator output and fills in the fields the system computes itself:
 * pull request identity, summary totals and run metadata.
 * @throws ReviewError (STRUCTURED_OUTPUT_FAILED) when the output does not match ReviewReport
 */
export function finalizeReport(
  output: unknown,
  owner: string,
  repo: string,
  prNumber: number,
  durationMs: number
): ReviewReport {
  const draft = {
    ...(typeof output === 'object' && output !== null ? output : {}),
    pullRequest: { owner, repo, number: prNumber },
    summary: { totalFiles: 0, overallScore: 0, criticalIssues: 0, highPriorityTests: 0, refactoringOpportunities: 0 },
    metadata: { analyzedAt: new Date().toISOString(), duration: durationMs, agentVersions: AGENT_VERSIONS }
  };

  const parsed = ReviewReportSchema.safeParse(draft);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 10).map(i => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new ReviewError(
      `The review output did not match the ReviewReport schema: ${issues.join('; ')}`,
      ErrorCodes.STRUCTURED_OUTPUT_FAILED,
      { issues }
    );
  }

  const report = parsed.data;
  report.summary = summarize(report);
  return report;
}

const FAILED_PREFIX = 'ANALYSIS FAILED';

/** Computes the summary totals from the per-file results. Failed analyses are excluded from the score. */
export function summarize(report: ReviewReport): ReviewReport['summary'] {
  const scored = report.fileReviews
    .map(r => r.codeQuality)
    .filter(q => !q.summary.startsWith(FAILED_PREFIX));
  const overallScore = scored.length === 0
    ? 0
    : Math.round(scored.reduce((sum, q) => sum + q.overallScore, 0) / scored.length);

  return {
    totalFiles: report.fileReviews.length,
    overallScore,
    criticalIssues: report.fileReviews.reduce(
      (n, r) => n + r.codeQuality.issues.filter(i => i.severity === 'critical').length, 0
    ),
    highPriorityTests: report.fileReviews.reduce(
      (n, r) => n + r.testCoverage.untestedPaths.filter(p => p.priority === 'critical' || p.priority === 'high').length, 0
    ),
    refactoringOpportunities: report.fileReviews.reduce(
      (n, r) => n + r.refactorings.suggestions.length, 0
    )
  };
}
