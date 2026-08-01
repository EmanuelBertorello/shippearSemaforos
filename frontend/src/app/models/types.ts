export type LatLng = { lat: number; lng: number };

export type VehicleType = "ambulancia" | "policia" | "bomberos";
export type TrafficLightState = "verde" | "rojo";
export type VehicleStatus = "patrulla" | "urgencia";

export interface GraphNode {
  id: string;
  position: LatLng;
  streetNames: string[];
  neighbors: string[];
  label?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  path: LatLng[];
  tier: "major" | "minor";
}

export interface Hospital {
  name: string;
  nodeId: string;
  position: LatLng;
}

export interface GridResponse {
  center: LatLng;
  urgenciaSpeedThresholdKmh: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  hospitals: Hospital[];
}

export interface TrafficLight {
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
  progress: number;
  speedKmh: number;
  bearingDeg: number;
  position: LatLng;
  status: VehicleStatus;
  urgenciaStartedAt: number | null;
  predictedPathNodeIds: string[];
  route: string[] | null;
  destinationNodeId: string | null;
  dispatchPhase: "toScene" | "toHospital" | null;
  hospitalName: string | null;
}

export interface DispatchResult {
  ok: boolean;
  vehicleId?: string;
  reason?: string;
}

export interface SimulationState {
  serverTime: number;
  /** Solo los semaforos que cambiaron desde el ultimo tick (no todos). */
  trafficLightsChanged: TrafficLight[];
  vehicles: Vehicle[];
  activeUrgencias: number;
  syncedTrafficLights: number;
  totalTrafficLights: number;
}

export interface UrgenciaEvent {
  vehicleId: string;
  vehicleLabel: string;
  startedAt: number;
  endedAt: number | null;
  pathNodeIds: string[];
}
