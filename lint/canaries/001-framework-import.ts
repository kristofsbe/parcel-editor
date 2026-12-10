// Known-bad canary for 001-geom-no-framework-imports. Never imported or built.
import maplibregl from 'maplibre-gl';
import { useState } from 'react';

export function canary(): number {
  const [count] = useState(0);
  const el = document.getElementById('map');
  return count + (el ? 1 : 0) + (maplibregl ? 1 : 0);
}
