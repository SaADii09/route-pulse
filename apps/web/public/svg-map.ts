// Pure-SVG schematic map renderer
// No WebGL, no external script required, works offline.
//
// This is the console's actual map: an earlier MapLibre GL path existed but
// was never called from the client, so the schematic below is what an operator
// really sees. The colours below are the design-system tokens from app.css,
// spelled as literals because SVG attributes cannot read CSS custom properties.

type Node = { id: number; x: number; y: number };
type Closure = { edge: number; reason: string; perMille: number };

/** Design-system tokens (mirrors :root in app.css). */
const C = {
  route: "#06b6d4",
  origin: "#3fb950",
  destination: "#f59e0b",
  closure: "#f85149",
  closureSoft: "rgba(248, 81, 73, 0.75)",
  grid: "rgba(45, 60, 78, 0.35)",
  label: "#8d9bab",
} as const;

// Renders an SVG map given node coordinates, a route through node IDs,
// and a list of closure edge IDs. The SVG is appended into the given container.
export function renderSVGMap(
  nodes: Node[],
  routeNodeIds: number[],
  closures: Closure[],
  container: HTMLElement
): void {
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

  // Clear container and create SVG
  container.innerHTML = "";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `${minX} ${minY} ${rangeX} ${rangeY}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  // Size to the container in PERCENTAGES, not the measured pixel width. A
  // fixed pixel width freezes at whatever the container was when the route
  // was drawn, so narrowing the window leaves the SVG wider than its box and
  // the whole document scrolls sideways — which is exactly what the E2E
  // overflow assertion forbids. The viewBox does the scaling instead.
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.setAttribute("role", "presentation");

  // Render route polyline
  if (routeNodeIds.length >= 2) {
    const routeNodeMap = new Map(nodes.map(n => [n.id, n]));
    const routeCoords: [number, number][] = [];

    for (const nodeId of routeNodeIds) {
      const node = routeNodeMap.get(nodeId);
      if (node) {
        routeCoords.push([node.x, node.y]);
      }
    }

    if (routeCoords.length >= 2) {
      const pathData = routeCoords
        .map(([x, y]) => `${x},${y}`)
        .join(" ");
      // One stroked polyline. A first attempt at a filled path used to be built
      // here and then dropped with container.removeChild(...) — but it was never
      // appended to any parent, so that removeChild threw
      // "NotFoundError: The node to be removed is not a child of this node.",
      // which killed the whole route render.
      const properPath = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      properPath.setAttribute("d", `M${pathData}`);
      properPath.setAttribute("fill", "none");
      properPath.setAttribute("stroke", C.route);
      properPath.setAttribute("stroke-width", String(3));
      properPath.setAttribute("stroke-linecap", "round");
      properPath.setAttribute("stroke-linejoin", "round");
      svg.appendChild(properPath);
    }

    // Add route start/end markers: origin green, destination amber — the same
    // legend the operator reads under the map.
    routeCoords.forEach(([x, y], i) => {
      const marker = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      marker.setAttribute("cx", x.toString());
      marker.setAttribute("cy", y.toString());
      marker.setAttribute("r", String(5));
      marker.setAttribute("fill", i === 0 ? C.origin : C.destination);
      svg.appendChild(marker);
    });
  }

  // Add closure markers. Positions are schematic: the road graph's real x/y
  // live server-side, so these are distributed across the chart band rather
  // than placed on actual edges. The label states the edge and factor, which
  // is the part an operator acts on.
  closures.forEach((closure, idx) => {
    const numClosures = Math.max(1, closures.length);
    const index = idx % numClosures;
    const markerX = (index / Math.max(1, numClosures - 1)) * rangeX + minX;
    const markerY = minY + 20; // just above the route band

    const circle = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle"
    );
    circle.setAttribute("cx", markerX.toString());
    circle.setAttribute("cy", markerY.toString());
    circle.setAttribute("r", String(4));
    circle.setAttribute("fill", C.closure);
    circle.setAttribute("opacity", "0.8");
    svg.appendChild(circle);

    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("x", markerX.toString());
    text.setAttribute("y", (markerY + 12).toString());
    text.setAttribute("font-size", "10");
    text.setAttribute("font-family", "ui-monospace, monospace");
    text.setAttribute("fill", C.closure);
    text.textContent = `Block ${closure.edge} (${closure.perMille}‰)`;
    svg.appendChild(text);
  });

  container.appendChild(svg);
}

// Export a type that the console can use
export type { Node };

// Default export for compatibility
export default {
  renderSVGMap,
};