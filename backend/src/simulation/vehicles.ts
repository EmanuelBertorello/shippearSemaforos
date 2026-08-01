import { GraphNode, Vehicle, VehicleType } from "./types";
import { bearingBetween, getEdgePath, nearestNodeId, pathLengthMeters, pointAlongPath } from "./grid";

interface FleetSeed {
  id: string;
  label: string;
  type: VehicleType;
}

export const FLEET_SEED: FleetSeed[] = [
  { id: "amb-1", label: "Ambulancia 101", type: "ambulancia" },
  { id: "amb-2", label: "Ambulancia 102", type: "ambulancia" },
  { id: "amb-3", label: "Ambulancia 103", type: "ambulancia" },
  { id: "pol-1", label: "Patrullero 12", type: "policia" },
  { id: "pol-2", label: "Patrullero 27", type: "policia" },
  { id: "pol-3", label: "Patrullero 34", type: "policia" },
  { id: "bom-1", label: "Autobomba 3", type: "bomberos" },
  { id: "bom-2", label: "Autobomba 7", type: "bomberos" },
];

const PATROL_SPEED_MIN = 18;
const PATROL_SPEED_MAX = 34;

// Fracciones (lat, lng) dentro del bounding box real de la red, usadas para
// arrancar cada vehiculo en un sector distinto de la ciudad, bien separados
// entre si, en vez de amontonados en el centro.
const SECTOR_FRACTIONS: [number, number][] = [
  [0.1, 0.1],
  [0.1, 0.5],
  [0.1, 0.9],
  [0.5, 0.1],
  [0.5, 0.9],
  [0.9, 0.1],
  [0.9, 0.5],
  [0.9, 0.9],
];

function sectorNodeId(nodes: Map<string, GraphNode>, index: number): string {
  const positions = Array.from(nodes.values()).map((n) => n.position);
  const lats = positions.map((p) => p.lat);
  const lngs = positions.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  const [latFrac, lngFrac] = SECTOR_FRACTIONS[index % SECTOR_FRACTIONS.length];
  const target = {
    lat: minLat + latFrac * (maxLat - minLat),
    lng: minLng + lngFrac * (maxLng - minLng),
  };
  return nearestNodeId(nodes, target);
}

/** Elige un vecino al azar, evitando el nodo del que se viene salvo que sea la unica opcion. */
export function pickRandomNeighbor(nodes: Map<string, GraphNode>, currentId: string, cameFromId: string | null): string {
  const node = nodes.get(currentId)!;
  const options = cameFromId ? node.neighbors.filter((id) => id !== cameFromId) : node.neighbors;
  const pool = options.length > 0 ? options : node.neighbors;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function createFleet(nodes: Map<string, GraphNode>): Map<string, Vehicle> {
  const vehicles = new Map<string, Vehicle>();

  FLEET_SEED.forEach((seed, index) => {
    const currentNodeId = sectorNodeId(nodes, index);
    const targetNodeId = pickRandomNeighbor(nodes, currentNodeId, null);
    const currentNode = nodes.get(currentNodeId)!;

    vehicles.set(seed.id, {
      id: seed.id,
      label: seed.label,
      type: seed.type,
      currentNodeId,
      targetNodeId,
      progress: Math.random() * 0.3,
      speedKmh: PATROL_SPEED_MIN + Math.random() * (PATROL_SPEED_MAX - PATROL_SPEED_MIN),
      bearingDeg: bearingBetween(nodes, currentNodeId, targetNodeId),
      position: currentNode.position,
      status: "patrulla",
      urgenciaStartedAt: null,
      predictedPathNodeIds: [],
      route: null,
      destinationNodeId: null,
      dispatchPhase: null,
      hospitalName: null,
    });
  });

  return vehicles;
}

/**
 * Avanza un vehiculo a lo largo de la poligonal real de su arista actual,
 * segun su velocidad. Devuelve true si el vehiculo llego a un nuevo nodo en
 * este tick (util para recalcular la ventana de prediccion de la urgencia).
 */
export function advanceVehicle(vehicle: Vehicle, nodes: Map<string, GraphNode>, dtSeconds: number): boolean {
  const edgePath = getEdgePath(nodes, vehicle.currentNodeId, vehicle.targetNodeId);
  const edgeLength = Math.max(pathLengthMeters(edgePath), 1);

  const metersPerSecond = (vehicle.speedKmh * 1000) / 3600;
  vehicle.progress += (metersPerSecond * dtSeconds) / edgeLength;

  let arrived = false;

  if (vehicle.progress >= 1) {
    arrived = true;
    vehicle.progress = 0;
    const previousNodeId = vehicle.currentNodeId;
    vehicle.currentNodeId = vehicle.targetNodeId;

    // la ventana de prediccion trae al frente el nodo al que se acaba de
    // llegar (todavia no se deslizo) - hay que sacarlo antes de leer el
    // proximo destino, si no el vehiculo apunta a si mismo (arista de largo 0).
    if (vehicle.status === "urgencia" && vehicle.predictedPathNodeIds[0] === vehicle.currentNodeId) {
      vehicle.predictedPathNodeIds.shift();
    }

    let nextTarget: string;
    if (vehicle.status === "urgencia" && vehicle.predictedPathNodeIds.length > 0) {
      nextTarget = vehicle.predictedPathNodeIds[0];
    } else {
      nextTarget = pickRandomNeighbor(nodes, vehicle.currentNodeId, previousNodeId);
    }

    vehicle.targetNodeId = nextTarget;
    vehicle.bearingDeg = bearingBetween(nodes, vehicle.currentNodeId, vehicle.targetNodeId);
  }

  const currentEdgePath = getEdgePath(nodes, vehicle.currentNodeId, vehicle.targetNodeId);
  vehicle.position = pointAlongPath(currentEdgePath, vehicle.progress);

  return arrived;
}
