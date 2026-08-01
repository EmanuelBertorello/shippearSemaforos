import { GraphNode, SimulationState, TrafficLight, TrafficLightPublic, UrgenciaEvent, Vehicle, VehicleType } from "./types";
import { addressLabel, buildGrid } from "./grid";
import { initTrafficLights, tickTrafficLights } from "./trafficLights";
import { createFleet, advanceVehicle } from "./vehicles";
import { ResolvedHospital, nearestHospital, resolveHospitals } from "./hospitals";
import {
  URGENCIA_DURATION_MS,
  URGENCIA_MAX_DISPATCH_DURATION_MS,
  URGENCIA_SPEED_THRESHOLD_KMH,
  startUrgencia,
  dispatchToDestination,
  redirectToDestination,
  slidePredictionWindow,
  hasReachedDispatchDestination,
  endUrgencia,
  buildUrgenciaEvent,
} from "./urgencia";

export interface HistoryStore {
  addEvent(event: UrgenciaEvent): Promise<void> | void;
  listEvents(): Promise<UrgenciaEvent[]> | UrgenciaEvent[];
}

export interface DispatchResult {
  ok: boolean;
  vehicleId?: string;
  reason?: string;
}

const TICK_MS = 200;

interface UrgenciaTracking {
  startedAt: number;
  touchedNodeIds: Set<string>;
}

export class SimulationEngine {
  private nodes: Map<string, GraphNode>;
  private lights: Map<string, TrafficLight>;
  private vehicles: Map<string, Vehicle>;
  private hospitals: ResolvedHospital[];
  private tracking = new Map<string, UrgenciaTracking>();
  private lastTickAt = Date.now();
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastLightSignature = new Map<string, string>();

  constructor(private history: HistoryStore, private onTick: (state: SimulationState) => void) {
    this.nodes = buildGrid();
    this.lights = initTrafficLights(this.nodes);
    this.vehicles = createFleet(this.nodes);
    this.hospitals = resolveHospitals(this.nodes);
  }

  start(): void {
    if (this.timer) return;
    this.lastTickAt = Date.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Fuerza el ingreso en urgencia de una ambulancia puntual, sin destino conocido (usado por la demo/UI). */
  forceUrgencia(vehicleId: string): boolean {
    const vehicle = this.vehicles.get(vehicleId);
    if (!vehicle || vehicle.type !== "ambulancia" || vehicle.status === "urgencia") return false;
    const now = Date.now();
    startUrgencia(vehicle, this.nodes, this.lights, now);
    this.tracking.set(vehicle.id, { startedAt: now, touchedNodeIds: new Set(vehicle.predictedPathNodeIds) });
    return true;
  }

  /** Despacha la primera unidad disponible del tipo pedido hacia una direccion (nodeId) puntual. */
  dispatchVehicle(vehicleType: VehicleType, destinationNodeId: string): DispatchResult {
    if (!this.nodes.has(destinationNodeId)) {
      return { ok: false, reason: "Direccion inexistente" };
    }

    const available = Array.from(this.vehicles.values()).find((v) => v.type === vehicleType && v.status === "patrulla");
    if (!available) {
      return { ok: false, reason: `No hay ${vehicleType} disponibles (todas ocupadas)` };
    }

    const now = Date.now();
    const dispatched = dispatchToDestination(available, this.nodes, this.lights, destinationNodeId, now);
    if (!dispatched) {
      return { ok: false, reason: "No se encontro un camino hasta esa direccion" };
    }

    this.tracking.set(available.id, { startedAt: now, touchedNodeIds: new Set(available.predictedPathNodeIds) });
    return { ok: true, vehicleId: available.id };
  }

  getHistory(): Promise<UrgenciaEvent[]> | UrgenciaEvent[] {
    return this.history.listEvents();
  }

  /** Datos estaticos de la grilla (no cambian tick a tick): posiciones y calles de cada interseccion/semaforo. */
  getGrid(): GraphNode[] {
    return Array.from(this.nodes.values());
  }

  /** Direcciones disponibles para despachar una urgencia: nodeId + etiqueta legible. */
  getAddresses(): { nodeId: string; label: string }[] {
    return Array.from(this.nodes.values()).map((node) => ({ nodeId: node.id, label: addressLabel(node) }));
  }

  /** Hospitales de la ciudad anclados a la red (para dibujarlos en el mapa). */
  getHospitals(): ResolvedHospital[] {
    return this.hospitals;
  }

  /** Snapshot completo de semaforos, para inicializar a un cliente que recien se conecta. */
  getAllTrafficLightsPublic(): TrafficLightPublic[] {
    return Array.from(this.lights.values()).map(toPublicLight);
  }

  private tick(): void {
    const now = Date.now();
    const dtSeconds = (now - this.lastTickAt) / 1000;
    this.lastTickAt = now;

    tickTrafficLights(this.lights, now);

    for (const vehicle of this.vehicles.values()) {
      if (vehicle.status === "urgencia" && vehicle.urgenciaStartedAt !== null) {
        const maxDuration = vehicle.route !== null ? URGENCIA_MAX_DISPATCH_DURATION_MS : URGENCIA_DURATION_MS;
        if (now - vehicle.urgenciaStartedAt >= maxDuration) {
          this.finishUrgencia(vehicle);
        }
      }

      const arrived = advanceVehicle(vehicle, this.nodes, Math.max(dtSeconds, 0));

      if (arrived && vehicle.status === "urgencia") {
        slidePredictionWindow(vehicle, this.nodes, this.lights);
        const track = this.tracking.get(vehicle.id);
        if (track) {
          for (const nodeId of vehicle.predictedPathNodeIds) track.touchedNodeIds.add(nodeId);
        }

        if (hasReachedDispatchDestination(vehicle)) {
          this.onReachedDispatchDestination(vehicle);
        }
      }
    }

    this.onTick(this.buildState(now));
  }

  /**
   * El vehiculo llego a su destino despachado. Si es una ambulancia que acaba
   * de llegar a la ESCENA, la rerutea al hospital mas cercano (manteniendo la
   * ola verde). En cualquier otro caso (bomberos, o ambulancia que ya llego al
   * hospital) cierra la urgencia.
   */
  private onReachedDispatchDestination(vehicle: Vehicle): void {
    if (vehicle.type === "ambulancia" && vehicle.dispatchPhase === "toScene") {
      const scene = this.nodes.get(vehicle.currentNodeId);
      const hospital = scene ? nearestHospital(this.hospitals, scene.position) : null;

      if (hospital && hospital.nodeId !== vehicle.currentNodeId) {
        const rerouted = redirectToDestination(vehicle, this.nodes, this.lights, hospital.nodeId, hospital.name);
        if (rerouted) {
          const track = this.tracking.get(vehicle.id);
          if (track) {
            for (const nodeId of vehicle.predictedPathNodeIds) track.touchedNodeIds.add(nodeId);
          }
          return;
        }
      }
    }

    this.finishUrgencia(vehicle);
  }

  private finishUrgencia(vehicle: Vehicle): void {
    const track = this.tracking.get(vehicle.id);
    endUrgencia(vehicle, this.lights);
    if (track) {
      const event = buildUrgenciaEvent(vehicle, track.startedAt, Date.now(), Array.from(track.touchedNodeIds));
      void this.history.addEvent(event);
      this.tracking.delete(vehicle.id);
    }
  }

  private buildState(now: number): SimulationState {
    const trafficLights = Array.from(this.lights.values());
    const vehicles = Array.from(this.vehicles.values());

    const trafficLightsChanged: TrafficLightPublic[] = [];
    for (const light of trafficLights) {
      const signature = `${light.state}|${light.overridden}|${light.overriddenBy}`;
      if (this.lastLightSignature.get(light.nodeId) !== signature) {
        this.lastLightSignature.set(light.nodeId, signature);
        trafficLightsChanged.push(toPublicLight(light));
      }
    }

    return {
      serverTime: now,
      trafficLightsChanged,
      vehicles,
      activeUrgencias: vehicles.filter((v) => v.status === "urgencia").length,
      syncedTrafficLights: trafficLights.filter((l) => l.overridden).length,
      totalTrafficLights: trafficLights.length,
    };
  }
}

function toPublicLight(light: TrafficLight): TrafficLightPublic {
  return { nodeId: light.nodeId, state: light.state, overridden: light.overridden, overriddenBy: light.overriddenBy };
}

export { URGENCIA_SPEED_THRESHOLD_KMH };
