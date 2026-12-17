# 🔍 Code Review Report

## Summary

| Metric | Value |
|--------|-------|
| **Overall Score** | 12/100 |
| **Files Reviewed** | 1 |
| **Critical Issues** | 3 |
| **High Priority Tests** | 4 |
| **Refactoring Opportunities** | 3 |

## 🎯 Top Recommendations

1. 🚨 **security**: searchTodos (src/todo.ts line 121) interpolates the keyword into the SQL text, allowing SQL injection. Replace it with a $1 bind parameter and build the '%keyword%' pattern in JavaScript. Also escape LIKE wildcards.
   - Files: src/todo.ts

2. 🚨 **security**: searchTodosByStatus (src/todo.ts line 132) concatenates the completed value into the SQL. Change the parameter to boolean and bind it with $1, or validate that the input is exactly 'true' or 'false' before binding.
   - Files: src/todo.ts

3. 🚨 **security**: getTodosByUser (src/todo.ts line 143) interpolates userId into the JOIN query, allowing SQL injection. Bind it with $1. Also add an authorization check so callers can only read todos they are allowed to see (IDOR).
   - Files: src/todo.ts

4. ⚠️ **best-practice**: The intentionally vulnerable functions sit in the same module as the sanitised, parameterised helpers. Keep them on a training branch or move them to an isolated module excluded from production builds. Do not merge them into the main module as written.
   - Files: src/todo.ts

5. ⚠️ **test-coverage**: None of the three new exports are covered by src/todo.test.ts, so changed-line coverage is 0%. Add tests that assert bound parameters and reject non-boolean status input. The suggested tests will fail until the injection fixes land, which is intended. Confirm the project's test runner before adding them.
   - Files: src/todo.ts, src/todo.test.ts

## 📁 File Details

### 📄 `src/todo.ts`

**Quality Score:** 12/100 | **Coverage:** ~0%

#### Issues (6)
  - Line 121: `critical` searchTodos interpolates the untrusted keyword parameter directly into the SQL text with a template literal (LIKE '%${keyword}%'). An attacker can break out of the string literal and inject arbitrary SQL, for example ' OR 1=1 -- or a UNION-based read of other tables. The function is exported and takes raw user input, so this is remotely exploitable. The comments say the flaw is intentional, but it is still a critical injection path if it ships.
  - Line 132: `critical` searchTodosByStatus concatenates the completed string straight into the SQL statement. Input such as '1 OR 1=1' or '0; DROP TABLE todos' is executed as SQL. The parameter is typed as string but is not validated at runtime.
  - Line 143: `critical` getTodosByUser places userId inside a template literal in the WHERE clause, allowing SQL injection. It also returns every todo for any user ID with no check that the caller is authorised to read that user's data (IDOR).

  *...and 3 more*

#### Test Gaps (6)
  - `searchTodos (line 119)` (critical priority)
  - `searchTodosByStatus (line 130)` (critical priority)

  *...and 4 more*

#### Refactoring Opportunities (3)
  - **pattern-improvement**: Replace string interpolation of keyword with a bound parameter, matching the $1 style used by getTodoById, updateTodoStatus and deleteTodo. The % wildcards are added in JavaScript and passed as the bound value.
  - **pattern-improvement**: Bind completed as a parameter instead of concatenating it into the SQL string. Valid 'true'/'false' values keep working; invalid values fail as bound-value errors rather than executing as SQL. Validate up front if a clearer error is wanted.

  *...and 1 more*

---

*Generated at 2026-12-17T05:18:59.961Z • Duration: 139014ms*
