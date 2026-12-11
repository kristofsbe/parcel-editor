// Which paths need the gate-change label. The enforcing copy lives inline in
// .github/workflows/gate-guard.yml (between `gate-paths:begin` and
// `gate-paths:end`), because gate-guard runs base-branch code without a
// checkout. This copy exists so the rules can be tested and used locally;
// scripts/gate-paths.test.ts fails if the two drift apart.

export const GATE_PREFIXES = ['.github/', 'lint/', 'proof/', 'scripts/'];
export const GATE_EXCLUDED = ['proof/out/'];
export const GATE_PATTERNS = [
  /^sgconfig\.yml$/,
  /^\.gitleaks\.toml$/,
  /^\.gitleaksignore$/,
  /(^|\/)\.gitignore$/,
  /(^|\/)\.ignore$/,
  /^\.gitattributes$/,
  /^\.node-version$/,
  /(^|\/)\.npmrc$/,
  /^pnpm-workspace\.yaml$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /(^|\/)(vite|vitest)\.config\.[^/]+$/,
  /(^|\/)\.oxlintrc[^/]*$/,
  /(^|\/)\.oxfmtrc[^/]*$/,
  /(^|\/)stryker\.config\.[^/]+$/,
  /(^|\/)thresholds[^/]*\.json$/,
];

export const isGatePath = (path: string): boolean =>
  !GATE_EXCLUDED.some((p) => path.startsWith(p)) &&
  (GATE_PREFIXES.some((p) => path.startsWith(p)) || GATE_PATTERNS.some((re) => re.test(path)));

/**
 * True when the "scripts" of the root package.json differ between two
 * versions (null: file absent), or either version does not parse.
 */
export const packageScriptsChanged = (
  baseText: string | null,
  headText: string | null,
): boolean => {
  const scripts = (text: string | null): string | null | undefined => {
    if (text === null) return null;
    try {
      return JSON.stringify((JSON.parse(text) as { scripts?: unknown }).scripts ?? {});
    } catch {
      return undefined;
    }
  };
  const before = scripts(baseText);
  const after = scripts(headText);
  return before === undefined || after === undefined || before !== after;
};
