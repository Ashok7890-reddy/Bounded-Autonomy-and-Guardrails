// Must be the first import: loads .env before the other modules read process.env.
import './load-env.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCliArgs, UsageError, USAGE } from './cli-args.js';
import { validateEnvironment } from './config/env.js';
import { CodeReviewOrchestrator } from './orchestrator.js';
import { ReportGenerator } from './utils/report-generator.js';
import { ReviewError, formatError } from './utils/error-handler.js';
import { logger } from './utils/logger.js';
import type { ReviewReport } from './types/report-types.js';

/**
 * Writes the JSON, Markdown and HTML reports to <projectRoot>/reports.
 * Returns the three file paths.
 */
export async function writeReports(report: ReviewReport, reportsDir: string): Promise<string[]> {
  const { owner, repo, number } = report.pullRequest;
  const baseName = `${owner}_${repo}_${number}`;
  const generator = new ReportGenerator();

  await mkdir(reportsDir, { recursive: true });
  const files: Array<[string, string]> = [
    [`${baseName}.json`, generator.generateJSONReport(report)],
    [`${baseName}.md`, generator.generateMarkdownReport(report)],
    [`${baseName}.html`, generator.generateHTMLReport(report)]
  ];

  const paths: string[] = [];
  for (const [name, content] of files) {
    const path = join(reportsDir, name);
    await writeFile(path, content, 'utf8');
    paths.push(path);
  }
  return paths;
}

async function main(): Promise<number> {
  let target;
  try {
    target = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`Error: ${error.message}`);
      console.error(USAGE);
      return 2;
    }
    throw error;
  }

  let env;
  try {
    env = validateEnvironment();
  } catch (error) {
    console.error(formatError(error));
    return 1;
  }

  console.log(`Reviewing ${target.owner}/${target.repo} PR #${target.prNumber} using ${env.model}`);
  console.log(env.authMethod === 'bedrock' ? '🔐 Using AWS Bedrock authentication' : '🔐 Using Anthropic API authentication');

  try {
    const orchestrator = new CodeReviewOrchestrator({ model: env.model, projectRoot: env.projectRoot });
    const report = await orchestrator.reviewPullRequest(target.owner, target.repo, target.prNumber);
    const paths = await writeReports(report, join(env.projectRoot, 'reports'));

    console.log(`\nOverall score: ${report.summary.overallScore}/100 (${report.summary.totalFiles} file(s) reviewed)`);
    console.log(`Critical issues: ${report.summary.criticalIssues} | Test gaps (high/critical): ${report.summary.highPriorityTests} | Refactorings: ${report.summary.refactoringOpportunities}`);
    console.log('Reports written:');
    for (const path of paths) console.log(`  ${path}`);
    return 0;
  } catch (error) {
    // Users get a one-line message. The full detail goes to logs/error.log.
    const message = error instanceof ReviewError ? `[${error.code}] ${error.message}` : formatError(error);
    logger.error('Review failed', { owner: target.owner, repo: target.repo, prNumber: target.prNumber, message });
    console.error(`Review failed: ${message}`);
    console.error('Details are in logs/error.log.');
    return 1;
  }
}

// Only run when executed directly, so the module can be imported in tests.
const isDirectRun = process.argv[1] !== undefined && /main\.(ts|js)$/.test(process.argv[1]);
if (isDirectRun) {
  main().then(code => { process.exitCode = code; });
}
