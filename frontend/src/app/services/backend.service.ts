import { Injectable, computed, signal } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { io, Socket } from "socket.io-client";
import { environment } from "../../environments/environment";
import {
  DispatchResult,
  GraphNode,
  GridResponse,
  LatLng,
  SimulationState,
  TrafficLight,
  UrgenciaEvent,
  Vehicle,
  VehicleType,
} from "../models/types";

interface LiveState {
  serverTime: number;
  vehicles: Vehicle[];
  overriddenLights: TrafficLight[];
  activeUrgencias: number;
  syncedTrafficLights: number;
  totalTrafficLights: number;
}

// Cloud Functions no sostiene bien conexiones WebSocket de Socket.io (cada
// request puede caer en una instancia distinta, y el request nunca pasa por
// nuestro http.Server real). En produccion usamos polling HTTP liviano; en
// local (backend propio con socket.io) usamos WebSocket normal.
const USE_POLLING = environment.production;
const LIVE_POLL_MS = 400;
const FULL_LIGHTS_POLL_MS = 2500;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpLatLng(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: lerp(a.lat, b.lat, t), lng: lerp(a.lng, b.lng, t) };
}

@Injectable({ providedIn: "root" })
export class BackendService {
  private socket: Socket | null = USE_POLLING ? null : io(environment.socketUrl || undefined);

  readonly connected = signal(false);
  readonly grid = signal<GridResponse | null>(null);
  readonly state = signal<SimulationState | null>(null);
  readonly history = signal<UrgenciaEvent[]>([]);
  readonly lastDispatchResult = signal<DispatchResult | null>(null);

  /** Vehiculo seleccionado (click en el mapa o en la lista) para mostrar su card de urgencia. */
  readonly selectedVehicleId = signal<string | null>(null);
  readonly selectedVehicle = computed(() => {
    const id = this.selectedVehicleId();
    if (!id) return null;
    return this.state()?.vehicles.find((v) => v.id === id) ?? null;
  });

  /** Mapa completo de semaforos, reconstruido a partir del snapshot inicial + deltas. */
  readonly trafficLightsById = signal<Map<string, TrafficLight>>(new Map());

  /** Posiciones de vehiculos interpoladas cuadro a cuadro para un movimiento fluido (no a saltos por tick/poll). */
  readonly renderedVehicles = signal<Vehicle[]>([]);

  private previousVehicles = new Map<string, Vehicle>();
  private latestVehicles = new Map<string, Vehicle>();
  private lastTickAt = performance.now();
  private tickDurationMs = 200;

  readonly nodesById = computed(() => {
    const map = new Map<string, GraphNode>();
    for (const node of this.grid()?.nodes ?? []) map.set(node.id, node);
    return map;
  });

  /** Bounding box de la grilla cargada, para sesgar el geocoder hacia la zona mapeada. */
  readonly gridBounds = computed<{ south: number; west: number; north: number; east: number } | null>(() => {
    const nodes = this.grid()?.nodes ?? [];
    if (nodes.length === 0) return null;
    let south = Infinity;
    let west = Infinity;
    let north = -Infinity;
    let east = -Infinity;
    for (const node of nodes) {
      south = Math.min(south, node.position.lat);
      north = Math.max(north, node.position.lat);
      west = Math.min(west, node.position.lng);
      east = Math.max(east, node.position.lng);
    }
    return { south, west, north, east };
  });

  readonly addresses = computed(() =>
    (this.grid()?.nodes ?? [])
      .map((n) => ({ nodeId: n.id, label: n.label ?? (n.streetNames.join(" y ") || `Intersección ${n.id}`) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  );

  /** Hospitales de la ciudad, para dibujarlos como referencia fija en el mapa. */
  readonly hospitals = computed(() => this.grid()?.hospitals ?? []);

  constructor(private http: HttpClient) {
    if (USE_POLLING) {
      this.startPolling();
    } else {
      this.startSocket();
    }

    this.http.get<GridResponse>(`${environment.apiUrl}/api/grid`).subscribe((grid) => this.grid.set(grid));
    this.refreshHistory();

    requestAnimationFrame(this.animate);
  }

  forceUrgencia(vehicleId: string): void {
    if (this.socket) {
      this.socket.emit("forceUrgencia", vehicleId);
    } else {
      this.http.post(`${environment.apiUrl}/api/force-urgencia`, { vehicleId }).subscribe();
    }
    setTimeout(() => this.refreshHistory(), 25_000);
  }

  dispatchVehicle(vehicleType: VehicleType, destinationNodeId: string): void {
    if (this.socket) {
      this.socket.emit("dispatchVehicle", { vehicleType, destinationNodeId });
    } else {
      this.http
        .post<DispatchResult>(`${environment.apiUrl}/api/dispatch`, { vehicleType, destinationNodeId })
        .subscribe((result) => this.lastDispatchResult.set(result));
    }
  }

  selectVehicle(vehicleId: string | null): void {
    this.selectedVehicleId.set(vehicleId);
  }

  refreshHistory(): void {
    this.http.get<UrgenciaEvent[]>(`${environment.apiUrl}/api/history`).subscribe((events) => this.history.set(events));
  }

  private startSocket(): void {
    const socket = this.socket!;
    socket.on("connect", () => this.connected.set(true));
    socket.on("disconnect", () => this.connected.set(false));
    socket.on("trafficLightsSnapshot", (lights: TrafficLight[]) => {
      this.trafficLightsById.set(new Map(lights.map((l) => [l.nodeId, l])));
    });
    socket.on("simulationState", (state: SimulationState) => this.onSimulationState(state));
    socket.on("dispatchVehicleResult", (result: DispatchResult) => this.lastDispatchResult.set(result));
  }

  private startPolling(): void {
    const pollFullLights = () => {
      this.http.get<TrafficLight[]>(`${environment.apiUrl}/api/traffic-lights`).subscribe({
        next: (lights) => this.applyLightUpdates(lights),
        error: () => undefined,
      });
    };
    pollFullLights();
    setInterval(pollFullLights, FULL_LIGHTS_POLL_MS);

    const pollLive = () => {
      this.http.get<LiveState>(`${environment.apiUrl}/api/live`).subscribe({
        next: (live) => {
          this.connected.set(true);
          const changed = this.applyLightUpdates(live.overriddenLights);
          this.onSimulationState({
            serverTime: live.serverTime,
            vehicles: live.vehicles,
            trafficLightsChanged: changed,
            activeUrgencias: live.activeUrgencias,
            syncedTrafficLights: live.syncedTrafficLights,
            totalTrafficLights: live.totalTrafficLights,
          });
        },
        error: () => this.connected.set(false),
      });
    };
    pollLive();
    setInterval(pollLive, LIVE_POLL_MS);
  }

  /** Actualiza el mapa local de semaforos y devuelve solo los que realmente cambiaron. */
  private applyLightUpdates(lights: TrafficLight[]): TrafficLight[] {
    const current = this.trafficLightsById();
    const changed: TrafficLight[] = [];
    const merged = new Map(current);

    for (const light of lights) {
      const prev = current.get(light.nodeId);
      if (!prev || prev.state !== light.state || prev.overridden !== light.overridden || prev.overriddenBy !== light.overriddenBy) {
        changed.push(light);
        merged.set(light.nodeId, light);
      }
    }

    if (changed.length > 0) this.trafficLightsById.set(merged);
    return changed;
  }

  private onSimulationState(state: SimulationState): void {
    this.state.set(state);

    const now = performance.now();
    this.tickDurationMs = this.lastTickAt ? Math.max(now - this.lastTickAt, 50) : 200;
    this.lastTickAt = now;

    this.previousVehicles = this.latestVehicles;
    this.latestVehicles = new Map(state.vehicles.map((v) => [v.id, v]));
  }

  private animate = (): void => {
    const now = performance.now();
    const t = Math.min(1, (now - this.lastTickAt) / this.tickDurationMs);

    const rendered: Vehicle[] = [];
    for (const vehicle of this.latestVehicles.values()) {
      const prev = this.previousVehicles.get(vehicle.id);
      const position = prev ? lerpLatLng(prev.position, vehicle.position, t) : vehicle.position;
      rendered.push({ ...vehicle, position });
    }
    this.renderedVehicles.set(rendered);

    requestAnimationFrame(this.animate);
  };
}
