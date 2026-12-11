// StrykerJS mutation testing for parcel-geom. Runs once per release (see docs/decisions.md, ADR-007).
// Run from this package: `vp run mutation` at the repo root, or `stryker run` here.

const concurrency = Number.parseInt(process.env.STRYKER_CONCURRENCY ?? '', 10);

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  // Stryker looks for `@stryker-mutator/*` plugins next to its own package,
  // which pnpm's isolated layout hides. Resolve the runner from here instead.
  plugins: [import.meta.resolve('@stryker-mutator/vitest-runner')],
  // The vitest runner resolves `vitest` from this package. package.json pins
  // `vitest` to the version Vite+ bundles and aliases `vite` to Vite+'s core,
  // so the runner and the tests (`vite-plus/test`) share one Vitest copy.
  vitest: { configFile: 'vite.config.ts', related: true },
  // The TypeScript checker needs the TS JS API, which TypeScript 7 does not ship.
  checkers: [],
  // The modules behind the editor's invariants: predicates, validity, area,
  // overlaps, cuts, split plans, the topology rule and snapping. divide.ts,
  // geojson.ts, crs.ts and grid.ts are left out to keep a run inside the
  // per-release budget (all modules: 29 minutes on an M4 with 4 workers; these: 20).
  mutate: [
    'src/predicates.ts',
    'src/area.ts',
    'src/validate.ts',
    'src/overlaps.ts',
    'src/arrangement.ts',
    'src/cut.ts',
    'src/splitPlan.ts',
    'src/topology.ts',
    'src/snap.ts',
  ],
  coverageAnalysis: 'perTest',
  // Many test files build fixtures at module load, so most mutants are also
  // covered "statically". Without this, each of them reruns every test file
  // (hours). With it, those mutants run only the tests that cover them, and
  // mutants reached only at module load are reported as ignored.
  ignoreStatic: true,
  // Release runs are full runs, so results do not depend on an earlier report.
  incremental: false,
  // ubuntu-latest has 4 vCPUs.
  concurrency: Number.isSafeInteger(concurrency) && concurrency > 0 ? concurrency : 4,
  timeoutMS: 10_000,
  // The sandbox sits two levels below the repo root, like this package, so the
  // tests' relative path to the shared fixtures (`../../../../fixtures/`) holds.
  tempDirName: '../../.stryker-tmp',
  // Stryker rewrites the sandbox tsconfig with the TS JS API, which TypeScript 7
  // lacks. The sandbox depth already keeps `extends` valid, so point the rewrite
  // at a file that does not exist and it is skipped.
  tsconfigFile: 'no-tsconfig-rewrite.json',
  reporters: ['json', 'html', 'clear-text', 'progress'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  clearTextReporter: { allowEmojis: false, logTests: false, reportScoreTable: true },
};
