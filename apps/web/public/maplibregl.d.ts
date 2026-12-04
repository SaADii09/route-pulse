// Minimal ambient types for the MapLibre GL browser global.
//
// MapLibre is deliberately NOT an npm dependency: map.ts injects the CDN
// <script> tag at runtime and the build publishes a global namespace on
// `window`. This file hand-declares only the surface that map.ts actually
// touches — nothing more. Delete it if a real @types/maplibre-gl dependency
// ever replaces the CDN script.
//
// Ambient global declaration file (no top-level import/export), so every
// declaration here is global and uses the `declare` modifier that .d.ts files
// require.

// GeoJSON "feature" inline source, as used by the route polyline layer.
declare interface MapLibreGeoJsonSource {
  type: string; // "feature"
  geometry: {
    type: string; // "LineString"
    coordinates: ReadonlyArray<readonly [number, number]>;
  };
}

// Single style layer (route polyline + marker symbols).
declare interface MapLibreLayer {
  id: string;
  type: string; // "line" | "symbol"
  source: string | MapLibreGeoJsonSource;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

// Single vector/geojson source added with addSource.
declare interface MapLibreSource {
  id: string;
  type: string; // "geojson"
  data?: unknown;
}

// Options passed to `new maplibregl.Map(...)`.
declare interface MapLibreMapOptions {
  container: HTMLElement | string;
  style?: string;
  center?: readonly [number, number];
  zoom?: number;
}

// Subset of the maplibregl.Map instance API used by the renderer.
declare interface MapLibreMap {
  on(event: string, handler: () => void): void;
  addLayer(layer: MapLibreLayer): void;
  addSource(source: MapLibreSource): void;
}

// The CDN script only populates this global once it has loaded, hence the
// `| undefined`: map.ts guards with `typeof maplibregl === "undefined"` before
// constructing a Map, and TypeScript narrows the type after that guard.
declare var maplibregl:
  | {
      Map: new (options: MapLibreMapOptions) => MapLibreMap;
    }
  | undefined;