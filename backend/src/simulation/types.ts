export type LatLng = { lat: number; lng: number };

export type VehicleType = "ambulancia" | "policia" | "bomberos";

export type TrafficLightState = "verde" | "rojo";

export interface GraphNode {
  id: string;
  position: LatLng;
  streetNames: string[]; // nombres reales (OSM) de las calles que se cruzan en este nodo
  neighbors: string[]; // ids de nodos adyacentes
}

export interface GraphEdge {
  from: string;
  to: string;
  /** Poligonal real (OSM) de la calle entre ambos nodos, para dibujar el trazado real, no una linea recta. */
  path: LatLng[];
  /** "major" = avenida/calle principal (siempre visible); "minor" = residencial (solo con zoom cercano). */
  tier: "major" | "minor";
}

export interface TrafficLight {
  nodeId: string;
  state: TrafficLightState;
  /** true mientras esta forzado en verde por una urgencia */
  overridden: boolean;
  /** id del vehiculo que motiva el override, si aplica */
  overriddenBy: string | null;
  /** timestamp del ultimo cambio de ciclo automatico */
  lastSwitchAt: number;
  cycleDurationMs: number;
}

/** Version liviana de TrafficLight para mandar por la red (sin los campos que solo usa el motor). */
export interface TrafficLightPublic {
  nodeId: string;
  state: TrafficLightState;
  overridden: boolean;
  overriddenBy: string | null;
}

export interface Vehicle {
  id: string;
  label: string;
  type: VehicleType;
  currentNodeId: string;
  targetNodeId: string;
  progress: number; // 0..1 a lo largo de la arista actual
  speedKmh: number;
  bearingDeg: number; // rumbo actual (0 = norte, 90 = este)
  position: LatLng;
  status: "patrulla" | "urgencia";
  urgenciaStartedAt: number | null;
  predictedPathNodeIds: string[]; // ventana de hasta 3 nodos adelante mientras esta en urgencia
  /**
   * Camino restante (mas alla de la ventana de 3) hacia un destino despachado
   * a mano. `null` = urgencia sin destino conocido (heuristica de rumbo).
   * `[]` = ruta ya consumida, esta por llegar al destino.
   */
  route: string[] | null;
  destinationNodeId: string | null;
  /**
   * Fase de una urgencia despachada: "toScene" mientras va a la direccion de la
   * urgencia, "toHospital" cuando (solo ambulancias) ya recogio y va al hospital
   * mas cercano. `null` = urgencia sin destino (heuristica de rumbo).
   */
  dispatchPhase: "toScene" | "toHospital" | null;
  /** Nombre del hospital destino cuando dispatchPhase === "toHospital". */
  hospitalName: string | null;
}

export interface UrgenciaEvent {
  vehicleId: string;
  vehicleLabel: string;
  startedAt: number;
  endedAt: number | null;
  pathNodeIds: string[];
}

export interface SimulationState {
  serverTime: number;
  /** Solo los semaforos que cambiaron desde el tick anterior (no todos). */
  trafficLightsChanged: TrafficLightPublic[];
  vehicles: Vehicle[];
  activeUrgencias: number;
  syncedTrafficLights: number;
  totalTrafficLights: number;
}
