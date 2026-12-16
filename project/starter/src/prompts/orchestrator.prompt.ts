import { ReviewReportJSONSchema } from '../types/report-types.js';

/**
 * Builds the orchestrator prompt for one pull request.
 *
 * The orchestrator fetches the PR data with the GitHub MCP tools, fans out the three
 * subagents (code-quality-analyzer, test-coverage-analyzer, refactoring-suggester) for each
 * reviewable file, and returns a ReviewReport as structured output.
 */
export function buildOrchestratorPrompt(
  owner: string,
  repo: string,
  prNumber: number,
  maxFiles: number = 10
): string {
  return `You are the orchestrator of an automated code review for GitHub pull request ${owner}/${repo}#${prNumber}.

## Step 1: Fetch the PR data
1. Call mcp__github__get_pull_request (owner "${owner}", repo "${repo}", pull_number ${prNumber}).
   Note the title and the head commit SHA (head.sha).
2. Call mcp__github__get_pull_request_files (owner "${owner}", repo "${repo}", pull_number ${prNumber}).
   Each entry has filename, status, and patch.
3. Choose the files to review:
   - Include source and test files with status "added", "modified", or "renamed" whose extension is
     .ts, .tsx, .js, .jsx, .mjs, .cjs, .py, .java, .go, .rb, or .rs.
   - Skip lock files, generated files, binaries, images, and removed files.
   - Review at most ${maxFiles} files. If there are more, keep the largest changes and say which ones you skipped in "recommendations".
4. For each chosen file, call mcp__github__get_file_contents (owner "${owner}", repo "${repo}", path <filename>,
   branch <head.sha>) to get the full head version of the file. Use the head SHA, not the branch name.

## Step 2: Invoke the subagents
For EVERY chosen file, invoke the Task tool three times, once for each subagent:
- subagent_type "code-quality-analyzer"
- subagent_type "test-coverage-analyzer"
- subagent_type "refactoring-suggester"

Each Task prompt must include: the file path, the PR patch for that file, the full head content of the file,
and (for test-coverage-analyzer) the list of all changed filenames in the PR.

Issue ALL the Task calls for all files in ONE message so the subagents run in parallel. Do not run them one at a time.

## Step 3: Aggregate the results
- Each subagent returns a JSON object. Parse it. If a subagent returns invalid JSON, errors, or nothing,
  do NOT drop that file. Fill that analyzer's result with: "summary" set to "ANALYSIS FAILED: <reason>",
  empty arrays, and overallScore or coverageEstimate of 0. The report must say the analysis failed.
- Build one entry per file in "fileReviews" with the file path, codeQuality, testCoverage, and refactorings.
- "recommendations": up to 10, ordered by priority (critical first). Each one names the category, the description,
  and the files involved. Include a recommendation for each failed analysis.
- "summary" and "metadata" are recomputed by the system. Still fill them with plausible values.
- "pullRequest" must be owner "${owner}", repo "${repo}", number ${prNumber}.

## Step 4: Output
Your final answer must be ONLY the ReviewReport JSON object, matching this JSON Schema exactly.
Do not wrap it in markdown and do not add text before or after it.
${JSON.stringify(ReviewReportJSONSchema)}
`;
}
