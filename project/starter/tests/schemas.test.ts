import { describe, it, expect } from 'vitest';
import {
  CodeQualityResultSchema,
  TestCoverageResultSchema,
  RefactoringSuggestionSchema,
  CodeQualityResultJSONSchema
} from '../src/types/analysis-results.js';
import { ReviewReportSchema } from '../src/types/report-types.js';

const validCodeQuality = {
  file: 'src/todo.ts',
  issues: [{
    line: 12,
    severity: 'critical' as const,
    category: 'security' as const,
    description: 'SQL built by string concatenation',
    suggestion: 'Use a parameterised query'
  }],
  overallScore: 40,
  summary: 'One critical issue'
};

const validTestCoverage = {
  file: 'src/premium.ts',
  hasTests: false,
  testFiles: [],
  untestedPaths: [{
    type: 'function' as const,
    location: 'applyDiscount (line 3)',
    priority: 'critical' as const,
    reasoning: 'Payment logic with no tests',
    suggestedTest: "it('applies 10% discount', () => { expect(applyDiscount(100)).toBe(90); });"
  }],
  coverageEstimate: 0,
  summary: 'No tests'
};

const validRefactoring = {
  file: 'src/todo.ts',
  suggestions: [{
    type: 'pattern-improvement' as const,
    location: 'addTodo (line 5)',
    impact: 'high' as const,
    description: 'Parameterise the query',
    before: 'db.query(`INSERT ... ${title}`)',
    after: "db.query('INSERT ... ?', [title])",
    benefits: 'Removes SQL injection'
  }],
  summary: 'One refactoring'
};

const validReport = {
  pullRequest: { owner: 'udacity', repo: 'cd14715-simple-todo-app', number: 2 },
  fileReviews: [{
    file: 'src/todo.ts',
    codeQuality: validCodeQuality,
    testCoverage: validTestCoverage,
    refactorings: validRefactoring
  }],
  summary: {
    totalFiles: 1,
    overallScore: 40,
    criticalIssues: 1,
    highPriorityTests: 1,
    refactoringOpportunities: 1
  },
  recommendations: [{
    priority: 'critical' as const,
    category: 'security',
    description: 'Fix SQL injection',
    files: ['src/todo.ts']
  }],
  metadata: {
    analyzedAt: '2026-12-16T00:00:00.000Z',
    duration: 1234,
    agentVersions: { orchestrator: '1.0.0' }
  }
};

describe('Analysis result schemas', () => {
  it('accepts a valid code quality result', () => {
    expect(CodeQualityResultSchema.safeParse(validCodeQuality).success).toBe(true);
  });

  it('rejects an overall score above 100', () => {
    const result = CodeQualityResultSchema.safeParse({ ...validCodeQuality, overallScore: 101 });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown severity', () => {
    const bad = { ...validCodeQuality, issues: [{ ...validCodeQuality.issues[0], severity: 'severe' }] };
    expect(CodeQualityResultSchema.safeParse(bad).success).toBe(false);
  });

  it('accepts a valid test coverage result and rejects a coverage estimate below 0', () => {
    expect(TestCoverageResultSchema.safeParse(validTestCoverage).success).toBe(true);
    expect(TestCoverageResultSchema.safeParse({ ...validTestCoverage, coverageEstimate: -1 }).success).toBe(false);
  });

  it('accepts a valid refactoring suggestion and rejects a missing before/after pair', () => {
    expect(RefactoringSuggestionSchema.safeParse(validRefactoring).success).toBe(true);
    const { after: _after, ...withoutAfter } = validRefactoring.suggestions[0]!;
    expect(RefactoringSuggestionSchema.safeParse({ ...validRefactoring, suggestions: [withoutAfter] }).success).toBe(false);
  });

  it('exports a JSON Schema describing the code quality object', () => {
    expect(CodeQualityResultJSONSchema.type).toBe('object');
    expect(JSON.stringify(CodeQualityResultJSONSchema)).toContain('overallScore');
  });
});

describe('ReviewReportSchema', () => {
  it('accepts a complete report', () => {
    expect(ReviewReportSchema.safeParse(validReport).success).toBe(true);
  });

  it('rejects a report without pull request identity', () => {
    const { pullRequest: _pr, ...rest } = validReport;
    expect(ReviewReportSchema.safeParse(rest).success).toBe(false);
  });

  it('rejects a recommendation with an unknown priority', () => {
    const bad = { ...validReport, recommendations: [{ ...validReport.recommendations[0], priority: 'urgent' }] };
    expect(ReviewReportSchema.safeParse(bad).success).toBe(false);
  });
});
