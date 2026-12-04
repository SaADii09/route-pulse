// Pure-SVG fallback map renderer
// No WebGL, no external script required.
// Renders the same route polyline and closure markers as the MapLibre view.

type Node = { id: number; x: number; y: number };
type Closure = { edge: number; reason: string; perMille: number };

// Renders an SVG map given node coordinates, a route through node IDs,
// and a list of closure edge IDs. The SVG is appended into the given container.
export function renderSVGMap(
  nodes: Node[],
  routeNodeIds: number[],
  closures: Closure[],
  container: HTMLElement
): void {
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

  // Clear container and create SVG
  container.innerHTML = "";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `${minX} ${minY} ${rangeX} ${rangeY}`);
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;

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
      const routePath = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      routePath.setAttribute(
        "d",
        `M${pathData} Z`
      );// fill for visibility
      routePath.setAttribute("fill", "#0066ff");
      routePath.setAttribute("stroke", "none");
      // Actually let's do it properly with stroke
      container.removeChild(routePath); // removed above
      const properPath = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      properPath.setAttribute("d", `M${pathData}`);
      properPath.setAttribute("fill", "none");
      properPath.setAttribute("stroke", "#0066ff");
      properPath.setAttribute("stroke-width", String(3));
      svg.appendChild(properPath);
    }

    // Add route start/end markers
    routeCoords.forEach(([x, y], i) => {
      const marker = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      marker.setAttribute("cx", x.toString());
      marker.setAttribute("cy", y.toString());
      marker.setAttribute("r", String(5));
      marker.setAttribute("fill", i === 0 ? "#ff0000" : "#10b981"); // start green/red end
      svg.appendChild(marker);
    });
  }

  // Add closure markers
  closures.forEach((closure, idx) => {
    // For the SVG fallback, we place closure markers at representative positions.
    // In a real implementation, we'd compute positions from the edge geometry.
    // Here we distribute them across the chart area.
    const numClosures = Math.max(1, closures.length);
    const index = idx % numClosures;

    // Simple distribution: spread across the width
    const markerX = (index / Math.max(1, numClosures - 1)) * rangeX + minX;
    const markerY = minY + 20; // slightly above the route area

    const circle = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle"
    );
    circle.setAttribute("cx", markerX.toString());
    circle.setAttribute("cy", markerY.toString());
    circle.setAttribute("r", String(4));
    circle.setAttribute("fill", "#dc3545");
    circle.setAttribute("opacity", "0.8");
    svg.appendChild(circle);

    // Text label
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("x", markerX.toString());
    text.setAttribute("y", (markerY + 12).toString());
    text.setAttribute("font-size", "10");
    text.setAttribute("fill", "#dc3545");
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