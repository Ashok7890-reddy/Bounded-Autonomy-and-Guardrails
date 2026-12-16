import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { TEST_COVERAGE_ANALYZER_PROMPT } from '../prompts/test-coverage-analyzer.prompt.js';

/**
 * Finds untested code paths and weak assertions, and writes the missing tests.
 * Tools: Skill (test idioms) and GitHub file reads (to locate existing tests).
 */
export const testCoverageAnalyzer: AgentDefinition = {
  description:
    'Finds test gaps and weak assertions for one changed source file, and writes concrete missing test code. Use for every changed code file that contains logic.',
  prompt: TEST_COVERAGE_ANALYZER_PROMPT,
  tools: ['Skill', 'mcp__github__get_file_contents'],
  model: 'inherit'
};
