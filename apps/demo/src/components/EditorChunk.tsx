// The editor and its stylesheet, loaded on demand in the browser only. The
// map, the MapLibre worker and the geometry stay out of the server bundle.
import '@kristofsbe/parcel-editor/styles.css';

export { ParcelEditor as default } from '@kristofsbe/parcel-editor';
