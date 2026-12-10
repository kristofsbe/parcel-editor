# Decisions

Short decision records. Newest last. Format: context, decision, consequences.

## ADR-001: Foundation tooling

- Date: 2026-12-11
- Status: accepted

### Context

The repo needs one entry point for static checks, tests, structure rules, secret scanning and runtime proof, usable by agents and CI from a clean checkout. TypeScript 7 has no JS compiler API, so tools that depend on it (dependency-cruiser, knip, typed ESLint) are out.

### Decision

- Vite+ 1.10.0 (`vite-plus` devDependency, exact) is the only tool runner. It manages Node (`.node-version`: 26.15.0) and pnpm (`packageManager`: pnpm@12.28.0). The global `vp` delegates to the repo-local `vite-plus`.
- `vp run verify` runs, in order: `vp check` (Oxfmt, Oxlint type-aware, tsrs type check), `tsc -b` (TypeScript 7.0.2, the type authority), `vp test`, `ast-grep scan`, `ast-grep test`, `scripts/lint-canaries.ts`, `scripts/tools/gitleaks.ts`.
- `vp run proof <scenario|all> --seed N` runs `proof/run.ts` with Node 26 type stripping. `vp run` passes arguments after the task name through unchanged.
- TypeScript: `tsconfig.base.json` holds the strict options (`module`/`moduleResolution: nodenext`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `composite` + `noEmit`). The root `tsconfig.json` is solution-style; packages join by adding a reference.
- Structure rules: ast-grep 0.51.3 rules in `lint/rules/`, rule tests with `valid`/`invalid` cases and committed snapshots in `lint/rule-tests/`, and known-bad canary files in `lint/canaries/`. `scripts/lint-canaries.ts` copies each canary into a scratch tree at a real repo path and requires exactly the expected rule ids, so the `files`/`ignores` globs are tested too. It also fails if a rule has no rule test with an `invalid` case or no canary.
- Secrets: gitleaks 8.30.1, downloaded per platform by `scripts/tools/gitleaks.ts`, sha256 pinned from the release checksums file, cached in `.cache/tools/` (gitignored), run with `--redact` on the history, staged and unstaged changes.
- CI (GitHub Actions, `ubuntu-latest`): jobs `verify`, `proof`, `workflow-lint` (actionlint 1.7.12 + zizmor 1.33.1 release binaries, sha256-checked); `gate-guard` on `pull_request_target`. All actions pinned by commit SHA; `permissions: contents: read`; checkout without persisted credentials.

### Deviations from the plan

- pnpm 12 blocks dependency build scripts by default. `allowBuilds` permits only `@ast-grep/cli`, whose postinstall replaces a Node shim with the native binary. `runtimeOnFail`/`pmOnFail: ignore` keep pnpm from managing Node or itself next to Vite+, as the Vite+ docs advise.
- `@types/node` 26.6.12 added as a devDependency: the proof runner and scripts use Node APIs, and TypeScript no longer includes `@types/*` by default.
- The type gate is `tsc -b` (build mode with `noEmit`) rather than `tsc --noEmit`, so project references are checked.
- ast-grep rules apply to one language each, so two extra rule ids exist: `001-geom-no-tsx` (no `.tsx` files in parcel-geom, so the TypeScript-only rules cannot be skipped) and `002-no-cast-to-validpolygon-tsx` (the cast ban for React components).
- Rule 001 is an allowlist (`proj4` and relative imports only), which also bans `node:` built-ins in pure code. Rule 003 also bans `performance.now`, `crypto.getRandomValues`, `crypto.randomUUID` and `new Date()`.
- `gate-guard` also covers `lint/canaries/` and `sgconfig.yml`, since changing them can weaken the structure rules.
- zizmor has no checksums file; its sha256 values are the release asset digests shown by GitHub.
- `vp check` type-checks with tsrs 7.1.0-rc.1 (bundled with Vite+ 1.10.0); `tsc` 7.0.2 stays the authority.

### Consequences

- One command per job in CI; the same commands run locally.
- gitleaks does not see untracked files until they are staged; CI scans the full history from a clean checkout.
- `gate-guard` runs the base-branch copy of its workflow, so it first runs on PRs opened after it is merged.
- Updating a rule message changes its snapshot: run `ast-grep test -U` and commit the snapshot with the rule.

## Rejected agent changes

Agent changes that a gate or review rejected, with the check that caught them.

- None yet.
