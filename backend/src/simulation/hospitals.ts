import { GraphNode, LatLng } from "./types";
import { distanceMeters, nearestNodeId } from "./grid";

export interface Hospital {
  name: string;
  /** Ubicacion aproximada; se ancla a la esquina mapeada mas cercana al inicializar. */
  position: LatLng;
}

export interface ResolvedHospital {
  name: string;
  nodeId: string;
  position: LatLng;
}

/**
 * Hospitales publicos reales de Rosario dentro del area mapeada. La posicion es
 * aproximada: al arrancar se ancla cada uno a la esquina (nodo del grafo) mas
 * cercana, asi el ruteo A* siempre tiene un destino valido sobre la red.
 */
export const HOSPITALS: Hospital[] = [
  { name: "Hospital de Emergencias Clemente Álvarez (HECA)", position: { lat: -32.9585, lng: -60.662 } },
  { name: "Hospital Provincial del Centenario", position: { lat: -32.944, lng: -60.66 } },
  { name: "Hospital Español", position: { lat: -32.952, lng: -60.664 } },
  { name: "Hospital de Niños Víctor J. Vilela", position: { lat: -32.9505, lng: -60.647 } },
  { name: "Hospital Provincial de Rosario", position: { lat: -32.9365, lng: -60.653 } },
];

/** Ancla cada hospital a la esquina mapeada mas cercana (una sola vez, al iniciar la simulacion). */
export function resolveHospitals(nodes: Map<string, GraphNode>): ResolvedHospital[] {
  return HOSPITALS.map((h) => {
    const nodeId = nearestNodeId(nodes, h.position);
    const node = nodes.get(nodeId);
    return { name: h.name, nodeId, position: node ? node.position : h.position };
  });
}

/** Devuelve el hospital mas cercano (linea recta) a un punto dado. */
export function nearestHospital(hospitals: ResolvedHospital[], from: LatLng): ResolvedHospital | null {
  let best: ResolvedHospital | null = null;
  let bestDist = Infinity;
  for (const hospital of hospitals) {
    const d = distanceMeters(from, hospital.position);
    if (d < bestDist) {
      bestDist = d;
      best = hospital;
    }
  }
  return best;
}
