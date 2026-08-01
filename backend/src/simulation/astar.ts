import { GraphNode, TrafficLight } from "./types";
import { distanceMeters, getEdgePath, pathLengthMeters } from "./grid";

/** Heap binario minimo simple, generico por (id, prioridad). */
class MinHeap {
  private items: { id: string; priority: number }[] = [];

  get size(): number {
    return this.items.length;
  }

  push(id: string, priority: number): void {
    this.items.push({ id, priority });
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].priority <= this.items[i].priority) break;
      [this.items[parent], this.items[i]] = [this.items[i], this.items[parent]];
      i = parent;
    }
  }

  pop(): string | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      while (true) {
        const left = i * 2 + 1;
        const right = i * 2 + 2;
        let smallest = i;
        if (left < this.items.length && this.items[left].priority < this.items[smallest].priority) smallest = left;
        if (right < this.items.length && this.items[right].priority < this.items[smallest].priority) smallest = right;
        if (smallest === i) break;
        [this.items[smallest], this.items[i]] = [this.items[i], this.items[smallest]];
        i = smallest;
      }
    }
    return top.id;
  }
}

const RED_LIGHT_PENALTY_SEC = 10;
const OCCUPIED_BY_OTHER_PENALTY_SEC = 6;

/**
 * A*: encuentra el camino de menor tiempo estimado entre dos nodos,
 * considerando el estado de transito ACTUAL de cada esquina (no solo
 * distancia): suma una penalizacion si el semaforo de la esquina esta en
 * rojo en este momento, y otra mas chica si ya esta tomada/sincronizada por
 * otro vehiculo de emergencia (para no mandar dos unidades por la misma
 * esquina). g(n) = tiempo acumulado real; h(n) = distancia recta al destino
 * / velocidad (admisible, ya que la distancia real por calle siempre es >=
 * a la distancia recta).
 */
export function findPathAStar(
  nodes: Map<string, GraphNode>,
  lights: Map<string, TrafficLight>,
  startId: string,
  endId: string,
  speedKmh: number,
  requestingVehicleId: string
): string[] | null {
  const goalNode = nodes.get(endId);
  const startNode = nodes.get(startId);
  if (!goalNode || !startNode) return null;
  if (startId === endId) return [startId];

  const speedMs = (speedKmh * 1000) / 3600;
  const goalPosition = goalNode.position;

  function heuristicSeconds(nodeId: string): number {
    const node = nodes.get(nodeId)!;
    return distanceMeters(node.position, goalPosition) / speedMs;
  }

  function edgeCostSeconds(fromId: string, toId: string): number {
    const path = getEdgePath(nodes, fromId, toId);
    const meters = pathLengthMeters(path);
    let cost = meters / speedMs;

    const light = lights.get(toId);
    if (light) {
      if (light.overridden && light.overriddenBy !== requestingVehicleId) {
        cost += OCCUPIED_BY_OTHER_PENALTY_SEC;
      } else if (!light.overridden && light.state === "rojo") {
        cost += RED_LIGHT_PENALTY_SEC;
      }
    }

    return cost;
  }

  const gScore = new Map<string, number>([[startId, 0]]);
  const cameFrom = new Map<string, string>();
  const closed = new Set<string>();
  const open = new MinHeap();
  open.push(startId, heuristicSeconds(startId));

  while (open.size > 0) {
    const current = open.pop()!;
    if (current === endId) {
      const path = [current];
      let step = current;
      while (cameFrom.has(step)) {
        step = cameFrom.get(step)!;
        path.push(step);
      }
      return path.reverse();
    }

    if (closed.has(current)) continue;
    closed.add(current);

    const node = nodes.get(current);
    if (!node) continue;

    for (const neighborId of node.neighbors) {
      if (closed.has(neighborId)) continue;

      const tentativeG = (gScore.get(current) ?? Infinity) + edgeCostSeconds(current, neighborId);
      if (tentativeG < (gScore.get(neighborId) ?? Infinity)) {
        cameFrom.set(neighborId, current);
        gScore.set(neighborId, tentativeG);
        open.push(neighborId, tentativeG + heuristicSeconds(neighborId));
      }
    }
  }

  return null;
}
