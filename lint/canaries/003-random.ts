// Known-bad canary for 003-no-math-random-in-geom. Never imported or built.
export function jitter(x: number): number {
  return x + Math.random() + Date.now();
}
