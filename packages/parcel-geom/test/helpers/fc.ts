const int = (name: string, fallback: number): number => {
  const v = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isSafeInteger(v) && v > 0 ? v : fallback;
};

/** Runs per property: FC_RUNS (default 1,000; test:long uses 10,000). */
export const FC_RUNS = int('FC_RUNS', 1000);

/** Fixed default seed; set FC_SEED to reproduce or vary a run. */
export const FC_SEED = int('FC_SEED', 20261211);

/** Runs for divideByArea properties (each call runs 20-60 cuts): FC_RUNS_HEAVY, default FC_RUNS / 10. */
export const FC_RUNS_HEAVY = int('FC_RUNS_HEAVY', Math.max(50, Math.floor(FC_RUNS / 10)));
