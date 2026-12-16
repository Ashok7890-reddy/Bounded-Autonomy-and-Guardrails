# Enterprise Multi-Agent Code Review Orchestrator

Build a production-ready multi-agent system that automates code review using the Claude Agent SDK.

## Project Overview

This system uses multiple specialized AI agents working together to provide comprehensive code reviews:

- **Main Orchestrator** - Coordinates the review process and aggregates results
- **Code Quality Analyzer** - Identifies code smells, anti-patterns, and best practice violations
- **Test Coverage Analyzer** - Evaluates test completeness and suggests missing test cases
- **Refactoring Suggester** - Recommends architectural improvements and refactoring opportunities

## What's Provided

This starter includes the infrastructure you need:

- **Type Definitions** (`src/types/`) - Zod schemas for validation
- **Logger** (`src/utils/logger.ts`) - Winston structured logging
- **Report Generator** (`src/utils/report-generator.ts`) - Markdown/HTML/JSON report generation
- **Project Config** - `package.json`, `tsconfig.json`, `.env.example`
- **Test Skeletons** (`tests/`) - Test file structure
- **Example Skill** (`.claude/skills/`) - Sample Claude skill

## What You Need to Implement

Your tasks:

1. **Agent Definitions** (`src/agents/`)
   - Code Quality Analyzer
   - Test Coverage Analyzer
   - Refactoring Suggester

2. **Prompts** (`src/prompts/`)
   - Orchestrator prompt
   - Agent-specific prompts

3. **MCP Configuration** (`src/config/mcp.config.ts`)
   - GitHub MCP server
   - ESLint MCP server

4. **Orchestrator** (`src/orchestrator.ts`)
   - Main coordination logic
   - Agent spawning and result aggregation

5. **Main Entry Point** (`src/main.ts`)
   - CLI argument parsing
   - Environment validation
   - Report generation

6. **Error Handler** (Recommended) (`src/utils/error-handler.ts`)
   - Custom `ReviewError` class
   - Retry logic with exponential backoff
   - Timeout wrapper

7. **Rate Limiter** (Optional) (`src/utils/rate-limiter.ts`)
   - Token bucket algorithm with sliding window
   - Request and token tracking
   - Concurrent request management

## Getting Started

### Prerequisites

- Node.js 20.19+, 22.13+ or 24+ (the Vite/Vitest toolchain used by the tests requires these)
- Anthropic API access (provided in Vocareum workspace) or [your own API key](https://console.anthropic.com/)
- [GitHub Personal Access Token](https://github.com/settings/tokens) (recommended - scopes: `repo`, `read:org`)

### Installation

**In Vocareum Workspace (Recommended):**

Your workspace comes pre-configured with Anthropic API credentials.

```bash
# Install dependencies from repository root (uses npm workspaces)
cd /voc/work/cd14715-claude-code-classroom
npm install

# Navigate to project and configure
cd project/starter
cp .env.example .env
```

**Local Setup:**

```bash
# Clone the repository
git clone https://github.com/udacity/cd14715-claude-code-classroom.git
cd cd14715-claude-code-classroom/project/starter

# Install dependencies
npm install

# Configure environment
cp .env.example .env
```

### Configuration

Edit `.env` with your settings:

**In Vocareum Workspace:**
```bash
# API credentials are already in your environment - don't add them here

# Model Configuration (REQUIRED)
ANTHROPIC_MODEL=claude-sonnet-4-5-20250929

# Project root (REQUIRED)
PROJECT_ROOT=/voc/work/cd14715-claude-code-classroom/project/starter

# GitHub Token (RECOMMENDED for higher rate limits)
# GITHUB_TOKEN=ghp_your-token-here

# Logging level (optional)
LOG_LEVEL=info
```

**Local Setup with Your Own API Key:**
```bash
# Your Anthropic API key
ANTHROPIC_API_KEY=sk-ant-your-key-here

# Model Configuration (REQUIRED)
ANTHROPIC_MODEL=claude-sonnet-4-5-20250929

# Project root (REQUIRED - update to your path)
PROJECT_ROOT=/absolute/path/to/project/starter

# GitHub Token (RECOMMENDED)
# GITHUB_TOKEN=ghp_your-token-here

# Logging level (optional)
LOG_LEVEL=info
```

### Running

```bash
# Development mode
npm run dev -- <owner> <repo> <pr-number>

# Production build
npm run build
npm start <owner> <repo> <pr-number>

# Example
npm run dev -- facebook react 12345
```

### Testing

```bash
# Run all tests
npm test

# Run specific test
npm test -- orchestrator.test.ts

# Watch mode
npm test -- --watch
```

## Vocareum Environment: SDK Configuration

When running in the Vocareum workspace (a containerized environment), you **must** pass the `env` option to `query()` calls to ensure the spawned processes can find Node.js. Use the provided helper:

```typescript
import { query } from "@anthropic-ai/claude-agent-sdk";
import { buildSdkEnv } from "./utils/sdk-env.js";

for await (const message of query({
  prompt: generateMessages(userPrompt),
  options: {
    model: process.env.ANTHROPIC_MODEL,
    allowedTools: ["Task"],
    agents: subagents,
    env: buildSdkEnv(),  // Required in Vocareum
  },
})) {
  // handle messages
}
```

**Why is this needed?** The Claude Agent SDK spawns child processes that need access to the `PATH` environment variable. In containerized environments, this isn't always inherited automatically, causing "spawn node ENOENT" errors.

## Key Technologies

- **Claude Agent SDK** - Multi-agent orchestration framework
- **Model Context Protocol (MCP)** - External data integration
- **Zod** - Schema validation and type safety
- **TypeScript** - Type-safe development
- **Vitest** - Testing framework
- **Winston** - Structured logging

## Success Criteria

Your implementation is complete when:

- [ ] TypeScript compiles without errors: `npm run build`
- [ ] All tests pass: `npm test`
- [ ] Can review a real PR: `npm start owner repo pr-number`
- [ ] Generates reports in at least one format (MD, HTML, JSON)
- [ ] Rate limiting prevents API throttling (Optional)
- [ ] Errors are handled gracefully (Recommended)

## Resources

- [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk)
- [Model Context Protocol](https://modelcontextprotocol.io/)
- [Anthropic API Docs](https://docs.anthropic.com/)
- [Zod Documentation](https://zod.dev/)

Good luck!

## Implementation Notes

### What runs where
- `src/main.ts` parses `<owner> <repo> <pr-number>`, validates the environment, runs the review, and writes
  `reports/<owner>_<repo>_<pr>.{json,md,html}`.
- `src/orchestrator.ts` runs one SDK `query()` per PR. The orchestrator fetches the PR with the GitHub MCP tools,
  calls `Task` for each of the three subagents on each file, and returns a `ReviewReport` as structured output
  (`outputFormat` built with `zod-to-json-schema`).
- The result is validated with `ReviewReportSchema.safeParse`. The system recomputes the summary totals and
  the metadata itself, so those numbers do not depend on the model.
- A subagent that fails is kept in the report with `ANALYSIS FAILED: ...` and is left out of the overall score.

### Safety
- Only read-only tools are allowed. `Bash`, `Write`, `Edit` and the web tools are in `disallowedTools`, and
  permission mode is the default, so unlisted tools are denied.
- Secrets are read only from the environment. Error messages never print key values.

### Rate limiting and retries
- `RateLimiter` (60 second sliding window, `maxConcurrent`) gates each review run. It does not see the
  subagent calls made inside the SDK process, so it limits runs rather than individual API requests.
- `withRetry` (exponential backoff with jitter) and `withTimeout` (`Promise.race`) wrap each run.
  Schema failures are not retried, because the same output would fail again.

### Limitations
- ESLint MCP lints files on local disk. PR files come from GitHub, so the ESLint tool only runs when the same
  path exists under `PROJECT_ROOT`. Otherwise the code-quality analyzer skips linting.
- Line numbers come from the model reading the head version of each file. The report-check step compares them
  with the real PR files.

## Tests

```bash
npm test                              # unit tests and mocked orchestrator tests (no API calls)
RUN_LIVE=1 npm test -- orchestrator   # adds the live test against octocat/Hello-World PR 1 (uses API and GitHub)
```

## Reports

Reports for the course PRs are written to `reports/`. Each run produces the three formats for one PR.
Do not edit them by hand. Re-run the PR to change them.
