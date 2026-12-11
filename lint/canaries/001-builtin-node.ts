// Known-bad canary for 001-geom-no-framework-imports. Never imported or built.
import { readFileSync } from 'node:fs';

export const canary = readFileSync;
