// Known-bad canary for 004-editor-state-pure. Never imported or built.
import { useReducer } from 'react';
import { validate } from '@kristofsbe/parcel-geom';

export function canary(): string {
  const id = `p${Date.now()}`;
  return typeof useReducer + typeof validate + id + String(window.innerWidth);
}
