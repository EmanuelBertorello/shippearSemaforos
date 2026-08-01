import { GraphNode, TrafficLight, UrgenciaEvent, Vehicle } from "./types";
import { bearingBetween } from "./grid";
import { findPathAStar } from "./astar";
import { overrideGreen, releaseAllForVehicle } from "./trafficLights";

export const URGENCIA_SPEED_THRESHOLD_KMH = 40;
export const URGENCIA_CRUISE_SPEED_KMH = 58;
export const URGENCIA_DURATION_MS = 24000;
/** Techo de seguridad para una urgencia despachada a destino (evita que quede colgada si algo falla). */
export const URGENCIA_MAX_DISPATCH_DURATION_MS = 180000;
const PREDICTION_WINDOW = 3;

function angularDiff(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Heuristica de prediccion de rumbo: desde `fromNodeId`, proyecta `hops` nodos
 * hacia adelante sobre el grafo priorizando en cada interseccion la
 * continuacion cuyo rumbo se aleje menos del rumbo de referencia (es decir,
 * "seguir derecho" pesa mas que doblar). No mueve al vehiculo, solo predice.
 */
export function predictPath(
  nodes: Map<string, GraphNode>,
  fromNodeId: string,
  referenceBearing: number,
  hops: number,
  cameFromId: string | null
): string[] {
  const path: string[] = [];
  let currentId = fromNodeId;
  let previousId = cameFromId;
  let bearing = referenceBearing;

  for (let i = 0; i < hops; i++) {
    const node = nodes.get(currentId)!;
    const candidates = node.neighbors.filter((id) => id !== previousId);
    const pool = candidates.length > 0 ? candidates : node.neighbors;

    if (pool.length === 0) break;

    let best = pool[0];
    let bestDiff = Infinity;
    for (const candidateId of pool) {
      const candidateBearing = bearingBetween(nodes, currentId, candidateId);
      const diff = angularDiff(candidateBearing, bearing);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = candidateId;
      }
    }

    bearing = bearingBetween(nodes, currentId, best);
    previousId = currentId;
    currentId = best;
    path.push(currentId);
  }

  return path;
}

/** Activa el modo urgencia en un vehiculo sin destino conocido: acelera y predice 3 cuadras adelante por rumbo. */
export function startUrgencia(vehicle: Vehicle, nodes: Map<string, GraphNode>, lights: Map<string, TrafficLight>, now: number): void {
  if (vehicle.status === "urgencia") return;
  vehicle.status = "urgencia";
  vehicle.speedKmh = URGENCIA_CRUISE_SPEED_KMH;
  vehicle.urgenciaStartedAt = now;
  vehicle.route = null;
  vehicle.destinationNodeId = null;
  vehicle.dispatchPhase = null;
  vehicle.hospitalName = null;

  const rest = predictPath(nodes, vehicle.targetNodeId, vehicle.bearingDeg, PREDICTION_WINDOW - 1, vehicle.currentNodeId);
  vehicle.predictedPathNodeIds = [vehicle.targetNodeId, ...rest];

  for (const nodeId of vehicle.predictedPathNodeIds) {
    overrideGreen(lights, nodeId, vehicle.id);
  }
}

/**
 * Despacha un vehiculo (cualquier tipo) hacia una direccion puntual: calcula
 * el camino de MENOR TIEMPO ESTIMADO con A* (no solo menos cuadras),
 * considerando el estado de transito actual de cada esquina (semaforos en
 * rojo, esquinas ya tomadas por otra emergencia), y sincroniza los semaforos
 * reales sobre ese camino. Devuelve false si no hay camino posible.
 */
export function dispatchToDestination(
  vehicle: Vehicle,
  nodes: Map<string, GraphNode>,
  lights: Map<string, TrafficLight>,
  destinationNodeId: string,
  now: number
): boolean {
  if (vehicle.status === "urgencia") return false;

  const fullPath = findPathAStar(nodes, lights, vehicle.targetNodeId, destinationNodeId, URGENCIA_CRUISE_SPEED_KMH, vehicle.id);
  if (!fullPath || fullPath.length === 0) return false;

  vehicle.status = "urgencia";
  vehicle.speedKmh = URGENCIA_CRUISE_SPEED_KMH;
  vehicle.urgenciaStartedAt = now;
  vehicle.destinationNodeId = destinationNodeId;
  vehicle.dispatchPhase = "toScene";
  vehicle.hospitalName = null;
  vehicle.predictedPathNodeIds = fullPath.slice(0, PREDICTION_WINDOW);
  vehicle.route = fullPath.slice(PREDICTION_WINDOW);

  for (const nodeId of vehicle.predictedPathNodeIds) {
    overrideGreen(lights, nodeId, vehicle.id);
  }

  return true;
}

/**
 * Rerutea una unidad que YA esta en urgencia hacia un nuevo destino (usado para
 * mandar la ambulancia al hospital mas cercano tras recoger en la escena).
 * Recalcula el camino de menor tiempo con A* desde la esquina actual y
 * re-sincroniza los semaforos. Devuelve false si no hay camino o ya esta ahi.
 */
export function redirectToDestination(
  vehicle: Vehicle,
  nodes: Map<string, GraphNode>,
  lights: Map<string, TrafficLight>,
  destinationNodeId: string,
  hospitalName: string | null
): boolean {
  if (vehicle.status !== "urgencia") return false;
  if (vehicle.currentNodeId === destinationNodeId) return false;

  const fullPath = findPathAStar(nodes, lights, vehicle.currentNodeId, destinationNodeId, URGENCIA_CRUISE_SPEED_KMH, vehicle.id);
  if (!fullPath || fullPath.length < 2) return false;

  // fullPath[0] === currentNodeId (donde ya esta); arrancamos desde el siguiente.
  const onward = fullPath.slice(1);
  vehicle.targetNodeId = onward[0];
  vehicle.progress = 0;
  vehicle.speedKmh = URGENCIA_CRUISE_SPEED_KMH;
  vehicle.destinationNodeId = destinationNodeId;
  vehicle.dispatchPhase = "toHospital";
  vehicle.hospitalName = hospitalName;
  vehicle.predictedPathNodeIds = onward.slice(0, PREDICTION_WINDOW);
  vehicle.route = onward.slice(PREDICTION_WINDOW);
  vehicle.bearingDeg = bearingBetween(nodes, vehicle.currentNodeId, vehicle.targetNodeId);

  for (const nodeId of vehicle.predictedPathNodeIds) {
    overrideGreen(lights, nodeId, vehicle.id);
  }

  return true;
}

/** Se llama cuando el vehiculo cruza una interseccion mientras esta en urgencia: desliza la ventana de 3 cuadras. */
export function slidePredictionWindow(vehicle: Vehicle, nodes: Map<string, GraphNode>, lights: Map<string, TrafficLight>): void {
  if (vehicle.status !== "urgencia") return;

  // libera el semaforo de la esquina que acaba de quedar atras del vehiculo
  const passedLight = lights.get(vehicle.currentNodeId);
  if (passedLight?.overriddenBy === vehicle.id) {
    passedLight.overridden = false;
    passedLight.overriddenBy = null;
    passedLight.state = "rojo";
    passedLight.lastSwitchAt = Date.now();
  }

  if (vehicle.route !== null) {
    // modo despacho a destino: extiende la ventana tirando de la ruta real
    while (vehicle.predictedPathNodeIds.length < PREDICTION_WINDOW && vehicle.route.length > 0) {
      const next = vehicle.route.shift()!;
      vehicle.predictedPathNodeIds.push(next);
      overrideGreen(lights, next, vehicle.id);
    }
    return;
  }

  // modo heuristico (sin destino conocido): predice un nodo mas adelante por rumbo
  const lastNodeId = vehicle.predictedPathNodeIds[vehicle.predictedPathNodeIds.length - 1] ?? vehicle.currentNodeId;
  const secondLastNodeId = vehicle.predictedPathNodeIds.length >= 2
    ? vehicle.predictedPathNodeIds[vehicle.predictedPathNodeIds.length - 2]
    : vehicle.currentNodeId;

  const [nextNodeId] = predictPath(nodes, lastNodeId, bearingBetween(nodes, secondLastNodeId, lastNodeId), 1, secondLastNodeId);

  if (nextNodeId && !vehicle.predictedPathNodeIds.includes(nextNodeId)) {
    vehicle.predictedPathNodeIds.push(nextNodeId);
    overrideGreen(lights, nextNodeId, vehicle.id);
  }
}

/** true si un vehiculo despachado a destino ya consumio toda su ruta (llego). */
export function hasReachedDispatchDestination(vehicle: Vehicle): boolean {
  return vehicle.route !== null && vehicle.route.length === 0 && vehicle.predictedPathNodeIds.length === 0;
}

export function endUrgencia(vehicle: Vehicle, lights: Map<string, TrafficLight>): void {
  vehicle.status = "patrulla";
  vehicle.urgenciaStartedAt = null;
  vehicle.predictedPathNodeIds = [];
  vehicle.route = null;
  vehicle.destinationNodeId = null;
  vehicle.dispatchPhase = null;
  vehicle.hospitalName = null;
  vehicle.speedKmh = 18 + Math.random() * 16;
  releaseAllForVehicle(lights, vehicle.id);
}

export function buildUrgenciaEvent(vehicle: Vehicle, startedAt: number, endedAt: number | null, pathNodeIds: string[]): UrgenciaEvent {
  return {
    vehicleId: vehicle.id,
    vehicleLabel: vehicle.label,
    startedAt,
    endedAt,
    pathNodeIds,
  };
}
