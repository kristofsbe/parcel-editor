// Known-bad canary for 004-editor-state-pure. Never imported or built.
export function nextId(): string {
  return `p${Math.floor(Math.random() * 1e9)}`;
}
