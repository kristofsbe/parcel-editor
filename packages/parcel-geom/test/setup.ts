import fc from 'fast-check';
import { FC_RUNS, FC_SEED } from './helpers/fc.ts';

// Failures print the seed and the counterexample path; rerun with FC_SEED=<seed>.
fc.configureGlobal({ numRuns: FC_RUNS, seed: FC_SEED });
