import path from "path";
import fs from "fs";
import { GraphEdge, GraphNode, LatLng } from "./types";

const METERS_PER_DEG_LAT = 111320;

interface RawNode {
  id: string;
  position: LatLng;
  streetNames: string[];
  neighbors: string[];
}
interface RawEdge {
  from: string;
  to: string;
  path: LatLng[];
}

const GRAPH_PATH = path.resolve(__dirname, "..", "..", "data", "rosario-graph.json");
const raw = JSON.parse(fs.readFileSync(GRAPH_PATH, "utf-8")) as { nodes: RawNode[]; edges: RawEdge[] };

const METERS_PER_DEG_LNG = 111320 * Math.cos((raw.nodes[0].position.lat * Math.PI) / 180);

// Mapa de aristas (bidireccional) con la poligonal real de la calle entre dos nodos.
const edgePaths = new Map<string, LatLng[]>();
for (const edge of raw.edges) {
  edgePaths.set(`${edge.from}->${edge.to}`, edge.path);
  edgePaths.set(`${edge.to}->${edge.from}`, [...edge.path].reverse());
}

export function buildGrid(): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  for (const n of raw.nodes) {
    nodes.set(n.id, { id: n.id, position: n.position, streetNames: n.streetNames, neighbors: n.neighbors });
  }
  return nodes;
}

/** Poligonal real (OSM) de la calle entre dos nodos vecinos. Fallback a linea recta si faltara el dato. */
export function getEdgePath(nodes: Map<string, GraphNode>, fromId: string, toId: string): LatLng[] {
  const found = edgePaths.get(`${fromId}->${toId}`);
  if (found) return found;
  const from = nodes.get(fromId);
  const to = nodes.get(toId);
  return from && to ? [from.position, to.position] : [];
}

export function allEdges(): GraphEdge[] {
  return raw.edges;
}

export function addressLabel(node: GraphNode): string {
  if (node.streetNames.length >= 2) return `${node.streetNames[0]} y ${node.streetNames[1]}`;
  if (node.streetNames.length === 1) return node.streetNames[0];
  return `Interseccion ${node.id}`;
}

export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * METERS_PER_DEG_LAT;
  const dLng = (b.lng - a.lng) * METERS_PER_DEG_LNG;
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

export function pathLengthMeters(path: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distanceMeters(path[i - 1], path[i]);
  return total;
}

/** Punto interpolado a lo largo de una poligonal real, segun progreso 0..1 por distancia recorrida. */
export function pointAlongPath(path: LatLng[], progress: number): LatLng {
  if (path.length === 0) return { lat: 0, lng: 0 };
  if (path.length === 1) return path[0];

  const total = pathLengthMeters(path);
  if (total === 0) return path[0];

  const targetDistance = Math.max(0, Math.min(1, progress)) * total;
  let covered = 0;

  for (let i = 1; i < path.length; i++) {
    const segLength = distanceMeters(path[i - 1], path[i]);
    if (covered + segLength >= targetDistance || i === path.length - 1) {
      const segProgress = segLength === 0 ? 0 : (targetDistance - covered) / segLength;
      const t = Math.max(0, Math.min(1, segProgress));
      return {
        lat: path[i - 1].lat + (path[i].lat - path[i - 1].lat) * t,
        lng: path[i - 1].lng + (path[i].lng - path[i - 1].lng) * t,
      };
    }
    covered += segLength;
  }

  return path[path.length - 1];
}

/** Rumbo (grados, 0=norte, 90=este) entre dos puntos. */
export function bearingBetweenPoints(a: LatLng, b: LatLng): number {
  const dLat = b.lat - a.lat;
  const dLng = b.lng - a.lng;
  const angle = (Math.atan2(dLng, dLat) * 180) / Math.PI;
  return (angle + 360) % 360;
}

/** Rumbo real de salida de un nodo hacia un vecino, usando los primeros puntos de la poligonal real (no la linea recta). */
export function bearingBetween(nodes: Map<string, GraphNode>, fromId: string, toId: string): number {
  const path = getEdgePath(nodes, fromId, toId);
  if (path.length >= 2) return bearingBetweenPoints(path[0], path[1]);
  const from = nodes.get(fromId)!;
  const to = nodes.get(toId)!;
  return bearingBetweenPoints(from.position, to.position);
}

export function nearestNodeId(nodes: Map<string, GraphNode>, target: LatLng): string {
  let bestId = "";
  let bestDist = Infinity;
  for (const node of nodes.values()) {
    const d = distanceMeters(node.position, target);
    if (d < bestDist) {
      bestDist = d;
      bestId = node.id;
    }
  }
  return bestId;
}

/** BFS: camino mas corto (en cuadras) entre dos nodos de la grilla. Incluye ambos extremos. */
export function findPath(nodes: Map<string, GraphNode>, startId: string, endId: string): string[] | null {
  if (startId === endId) return [startId];

  const visited = new Set<string>([startId]);
  const cameFrom = new Map<string, string>();
  const queue: string[] = [startId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const node = nodes.get(current);
    if (!node) continue;

    for (const neighborId of node.neighbors) {
      if (visited.has(neighborId)) continue;
      visited.add(neighborId);
      cameFrom.set(neighborId, current);

      if (neighborId === endId) {
        const path = [endId];
        let step = endId;
        while (step !== startId) {
          step = cameFrom.get(step)!;
          path.push(step);
        }
        return path.reverse();
      }

      queue.push(neighborId);
    }
  }

  return null;
}

export const GRID_CENTER: LatLng = (() => {
  const lats = raw.nodes.map((n) => n.position.lat);
  const lngs = raw.nodes.map((n) => n.position.lng);
  return {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
  };
})();
