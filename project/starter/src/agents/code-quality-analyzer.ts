import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { CODE_QUALITY_ANALYZER_PROMPT } from '../prompts/code-quality-analyzer.prompt.js';

/**
 * Finds security, performance and maintainability issues in one changed file.
 * Tools: Skill (language and security skills) and the ESLint MCP lint tool (local files only).
 */
export const codeQualityAnalyzer: AgentDefinition = {
  description:
    'Reviews one changed source file for security vulnerabilities, performance problems, bug risks and maintainability issues. Use for every changed code file.',
  prompt: CODE_QUALITY_ANALYZER_PROMPT,
  tools: ['Skill', 'mcp__eslint__lint-files'],
  model: 'inherit'
};
