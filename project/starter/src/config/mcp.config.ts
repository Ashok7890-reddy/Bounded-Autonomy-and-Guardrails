/**
 * Model Context Protocol (MCP) server configurations
 *
 * Required MCP Servers:
 * 1. GitHub - For PR/repo operations
 * 2. ESLint - For code linting and style analysis
 *
 * Both servers are started on demand with npx, so no global install is needed.
 *
 * Documentation:
 * - MCP Protocol: https://modelcontextprotocol.io
 * - GitHub MCP: https://github.com/modelcontextprotocol/servers/tree/main/src/github
 * - ESLint MCP: https://eslint.org/docs/latest/use/mcp
 */
import type { McpStdioServerConfig } from '@anthropic-ai/claude-agent-sdk';

/**
 * Builds the MCP server map. Reads the GitHub token at call time so that
 * values loaded from .env (dotenv runs before this) are picked up.
 */
export function buildMcpServersConfig(
  env: NodeJS.ProcessEnv = process.env
): Record<'github' | 'eslint', McpStdioServerConfig> {
  return {
    /**
     * GitHub MCP Server
     * Provides tools for GitHub API operations (PR metadata, changed files, file contents).
     * Tools are exposed as mcp__github__<tool>.
     */
    github: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: env.GITHUB_TOKEN ?? '' }
    },

    /**
     * ESLint MCP Server
     * Provides tools for linting files on local disk (exposed as mcp__eslint__<tool>).
     */
    eslint: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@eslint/mcp@latest'],
      env: {}
    }
  };
}
