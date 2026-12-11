// Known-bad canary for 001-geom-no-framework-imports. Never imported or built.
import { readFile } from 'fs/promises';

export const canary = readFile;
