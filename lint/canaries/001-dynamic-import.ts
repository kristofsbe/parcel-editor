// Known-bad canary for 001-geom-no-framework-imports. Never imported or built.
export const canary = await import('fs');
