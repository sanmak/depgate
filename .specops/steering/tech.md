---
name: 'Technology Stack'
description: 'Languages, frameworks, tools, and quality infrastructure'
inclusion: always
---

## Core Stack

TypeScript (strict, ESM, NodeNext) delivered as a JavaScript GitHub Action with `runs.using: node24`. Local dev on Node 24 (`.node-version`). No Node 26-only APIs until GitHub ships a `node26` runtime.

## Development Tools

npm (`npm ci --ignore-scripts`), Rollup to a single ESM bundle at `dist/index.js`, ESLint flat config with typescript-eslint strict and SPEC §9 bans (no eval, new Function, node:vm, child_process, computed dynamic imports), Prettier.

## Quality & Testing

Vitest, network-free unit tests (`npm test`); live tests opt-in (`npm run test:live`). `npm run all` must pass before a PR. CI on Node 24 and 26 with a dist drift check, zizmor, CodeQL (`javascript-typescript`, `actions`), PR title check, and workflow lockfile verification (`gh actions-lock --verify`). Decisions and deviations: `DECISIONS.md`.
