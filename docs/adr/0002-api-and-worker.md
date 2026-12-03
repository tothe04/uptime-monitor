# 0002: One codebase and image, separate API and worker processes

## Context
Answering the API and running checks have different load and failure behaviour, but one person maintains both.

## Decision
TypeScript with the built-in type stripping of Node.js 24 (no build step), one container image, different start commands.

## Consequences
- A stopped worker does not affect the API, and the worker can be scaled separately.
- Only one artifact has to be versioned and scanned.
- Type errors are caught only by `npm run typecheck`, so it is a mandatory CI step.
