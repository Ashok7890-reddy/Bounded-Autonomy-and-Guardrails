import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { REFACTORING_SUGGESTER_PROMPT } from '../prompts/refactoring-suggester.prompt.js';

/**
 * Proposes behaviour-preserving refactorings with before and after code.
 * Tools: Skill only; the file content is passed in the task prompt.
 */
export const refactoringSuggester: AgentDefinition = {
  description:
    'Suggests behaviour-preserving refactorings (extract function, rename, modernize, simplify, pattern improvements) with before and after code for one changed source file. Use for every changed code file.',
  prompt: REFACTORING_SUGGESTER_PROMPT,
  tools: ['Skill'],
  model: 'inherit'
};
