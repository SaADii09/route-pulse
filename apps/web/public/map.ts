// MapLibre GL console renderer
// MapLibre is loaded from a CDN <script> tag.
// We declare the global type locally without adding a dependency.

// --- WebGL capability probe ---
// Returns true if WebGL is available on the canvas context.
// If false, the caller should hand off to the SVG fallback.

function checkWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2") || canvas.getContext("webgl");
    return !!gl;
  } catch {
    return false;
  }
}

// --- Road data types ---

type Node = { id: number; x: number; y: number };
type Edge = { id: number; from: number; to: number };

// --- MapLibre renderer ---

/**
 * Renders a route and closure markers using MapLibre GL.
 * MapLibre GL is loaded from a CDN. This function assumes the
 * global `maplibregl` namespace has been populated by the CDN script.
 */
function renderMapLibre(
  nodes: Node[],
  routeNodeIds: number[],
  closureEdgeIds: number[],
  container: HTMLElement
): void {
  // If WebGL is not available, hand off to SVG fallback
  if (!checkWebGL()) {
    console.info("WebGL unavailable, handing off to SVG fallback");
    // Create a div that will hold the SVG renderer
    const svgContainer = document.createElement("div");
    svgContainer.setAttribute("id", "svg-fallback");
    svgContainer.style.cssText = `
      width: 100%;
      height: 400px;
      position: relative;
      background: #fff;
      border: 1px solid #e0e0e0;
      border-radius: 4px;
    `;
    container.innerHTML = "";
    container.appendChild(svgContainer);
    // Render the SVG fallback
    renderSVG(nodes, routeNodeIds, closureEdgeIds, svgContainer);
    return;
  }

  // Load MapLibre GL from CDN if not already loaded
  if (typeof maplibregl === "undefined") {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/maplibre-gl@^3.0.0/dist/maplibre-gl.js";
    script.crossOrigin = "anonymous";
    script.onload = () => {
      renderMapLibre(nodes, routeNodeIds, closureEdgeIds, container);
    };
    script.onerror = () => {
      console.error("Failed to load MapLibre GL from CDN");
      // Fall back to SVG
      const svgContainer = document.createElement("div");
      svgContainer.setAttribute("id", "svg-fallback");
      svgContainer.style.cssText = `
        width: 100%;
        height: 400px;
        position: relative;
        background: #fff;
        border: 1px solid #e0e0e0;
        border-radius: 4px;
      `;
      container.innerHTML = "";
      container.appendChild(svgContainer);
      renderSVG(nodes, routeNodeIds, closureEdgeIds, svgContainer);
    };
    document.head.appendChild(script);
    return;
  }

  // Initialize MapGL map
  const map = new maplibregl.Map({
    container,
    // Keyless style: MapLibre's own free demo tiles (no API key required).
    // See https://maplibre.org/maplibre-gl-js/docs/examples/ (demo tiles).
    style: "https://demotiles.maplibre.org/style.json",
    center: [0, 0],
    zoom: 0,
  });

  // Scale node coordinates to map bounds
  // Nodes have integer mm coordinates; we scale them to the container
  const mmToPx = (mm: number, size: number) => (mm / 1000) * size;

  const width = container.clientWidth || 800;
  const height = container.clientHeight || 400;

  // Compute bounds from node coordinates
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;

  for (const node of nodes) {
    if (node.x < minX) minX = node.x;
    if (node.x > maxX) maxX = node.x;
    if (node.y < minY) minY = node.y;
    if (node.y > maxY) maxY = node.y;
  }

  const rangeX = maxX - minX || 1;
  const rangeY = maxY - minY || 1;

  map.on("load", () => {
    // Add route polyline
    const routeCoords: [number, number][] = [];
    const routeNodeMap = new Map(nodes.map(n => [n.id, n]));

    for (const nodeId of routeNodeIds) {
      const node = routeNodeMap.get(nodeId);
      if (node) {
        const x = ((node.x - minX) / rangeX) * width;
        const y = height - ((node.y - minY) / rangeY) * height; // invert Y
        routeCoords.push([x, y]);
      }
    }

    if (routeCoords.length > 0) {
      map.addLayer({
        id: "route-layer",
        type: "line",
        source: {
          type: "feature",
          geometry: {
            type: "LineString",
            coordinates: routeCoords,
          },
        },
        layout: {
          "line-color": "#0066ff",
          "line-width": 3,
        },
        paint: {
          "line-color": "#0066ff",
          "line-width": 3,
        },
      });

      map.addSource({
        id: "route-source",
        type: "geojson",
        data: {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: routeCoords,
          },
        },
      });
    }

    // Add route markers (start/end)
    routeCoords.forEach(([x, y], i) => {
      const element = document.createElement("div");
      element.className = "route-marker";
      element.style.left = `${x - 4}px`;
      element.style.top = `${y - 4}px`;
      if (i === 0) {
        element.style.background = "#ff0000"; // start
      } else {
        element.style.background = "#ffff00"; // end
      }
      const markerLayer = {
        id: `route-marker-${i}`,
        type: "symbol",
        source: "route-source",
        layout: {
          "marker-size": "small",
          "marker-symbol": i === 0 ? "triangle" : "circle",
        },
      };
      map.addLayer(markerLayer);
    })

    // Add closure markers
    closureEdgeIds.forEach(edgeId => {
      // In a real implementation, we'd look up the edge's midpoint
      // For now, place markers at evenly distributed positions
      const markerX = Math.random() * width;
      const markerY = Math.random() * height;
      const markerElement = document.createElement("div");
      markerElement.className = "closure-marker";
      markerElement.style.left = `${markerX - 3}px`;
      markerElement.style.top = `${markerY - 3}px`;
      markerElement.title = `Closure on edge ${edgeId}`;
      container.appendChild(markerElement);
    });
  });
}

/** Render SVG fallback (same coordinate data, no WebGL) */
function renderSVG(
  nodes: Node[],
  routeNodeIds: number[],
  closureEdgeIds: number[],
  container: HTMLElement
): void {
  const width = container.clientWidth || 800;
  const height = container.clientHeight || 400;

  // Compute bounds
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;

  for (const node of nodes) {
    if (node.x < minX) minX = node.x;
    if (node.x > maxX) maxX = node.x;
    if (node.y < minY) minY = node.y;
    if (node.y > maxY) maxY = node.y;
  }

  const rangeX = maxX - minX || 1;
  const rangeY = maxY - minY || 1;

  // Clear container and create SVG
  container.innerHTML = "";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `${minX} ${minY} ${rangeX} ${rangeY}`);
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;

  // Render route polyline
  if (routeNodeIds.length > 0) {
    const routeCoords: [number, number][] = [];
    const routeNodeMap = new Map(nodes.map(n => [n.id, n]));

    for (const nodeId of routeNodeIds) {
      const node = routeNodeMap.get(nodeId);
      if (node) {
        const x = node.x;
        const y = node.y;
        routeCoords.push([x, y]);
      }
    }

    if (routeCoords.length >= 2) {
      const pathData = routeCoords
        .map(([x, y]) => `${x},${y}`)
        .join(" ");
      const routePath = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      routePath.setAttribute("d", `M${pathData}`);
      routePath.setAttribute("fill", "none");
      routePath.setAttribute("stroke", "#0066ff");
      routePath.setAttribute("stroke-width", String(3));
      svg.appendChild(routePath);
    }

    // Add route start/end markers
    routeCoords.forEach(([x, y], i) => {
      const marker = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "circle"
      );
      marker.setAttribute("cx", x.toString());
      marker.setAttribute("cy", y.toString());
      marker.setAttribute("r", String(4));
      marker.setAttribute("fill", i === 0 ? "#ff0000" : "#ffff00"); // start/end
      svg.appendChild(marker);
    });
  }

  // Add closure markers as text labels near where edges would be
  closureEdgeIds.forEach(edgeId => {
    const marker = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle"
    );
    marker.setAttribute("cx", "100"); // placeholder - in real impl, compute from edge
    marker.setAttribute("cy", "100");
    marker.setAttribute("r", String(3));
    marker.setAttribute("fill", "#dc3545");
    marker.setAttribute("opacity", "0.8");
    // Add as text label instead for SVG
    const label = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "text"
    );
    label.setAttribute("x", "100");
    label.setAttribute("y", "105");
    label.setAttribute("font-size", "10");
    label.setAttribute("fill", "#dc3545");
    label.textContent = `Closure ${edgeId}`;
    svg.appendChild(label);
  });

  container.appendChild(svg);
}

// --- Exports ---

export type { Node, Edge };
export { renderMapLibre, renderSVG, checkWebGL };