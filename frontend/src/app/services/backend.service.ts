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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpLatLng(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: lerp(a.lat, b.lat, t), lng: lerp(a.lng, b.lng, t) };
}

@Injectable({ providedIn: "root" })
export class BackendService {
  private socket: Socket = io(environment.socketUrl);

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

  /** Mapa completo de semaforos, reconstruido a partir del snapshot inicial + deltas por tick. */
  readonly trafficLightsById = signal<Map<string, TrafficLight>>(new Map());

  /** Posiciones de vehiculos interpoladas cuadro a cuadro para un movimiento fluido (no a saltos por tick). */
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

  readonly addresses = computed(() =>
    (this.grid()?.nodes ?? [])
      .map((n) => ({ nodeId: n.id, label: n.label ?? (n.streetNames.join(" y ") || `Intersección ${n.id}`) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  );

  constructor(private http: HttpClient) {
    this.socket.on("connect", () => this.connected.set(true));
    this.socket.on("disconnect", () => this.connected.set(false));
    this.socket.on("trafficLightsSnapshot", (lights: TrafficLight[]) => {
      this.trafficLightsById.set(new Map(lights.map((l) => [l.nodeId, l])));
    });
    this.socket.on("simulationState", (state: SimulationState) => this.onSimulationState(state));
    this.socket.on("dispatchVehicleResult", (result: DispatchResult) => this.lastDispatchResult.set(result));

    this.http.get<GridResponse>(`${environment.apiUrl}/api/grid`).subscribe((grid) => this.grid.set(grid));
    this.refreshHistory();

    requestAnimationFrame(this.animate);
  }

  forceUrgencia(vehicleId: string): void {
    this.socket.emit("forceUrgencia", vehicleId);
    setTimeout(() => this.refreshHistory(), 25_000);
  }

  dispatchVehicle(vehicleType: VehicleType, destinationNodeId: string): void {
    this.socket.emit("dispatchVehicle", { vehicleType, destinationNodeId });
  }

  selectVehicle(vehicleId: string | null): void {
    this.selectedVehicleId.set(vehicleId);
  }

  refreshHistory(): void {
    this.http.get<UrgenciaEvent[]>(`${environment.apiUrl}/api/history`).subscribe((events) => this.history.set(events));
  }

  private onSimulationState(state: SimulationState): void {
    this.state.set(state);

    if (state.trafficLightsChanged.length > 0) {
      const merged = new Map(this.trafficLightsById());
      for (const light of state.trafficLightsChanged) merged.set(light.nodeId, light);
      this.trafficLightsById.set(merged);
    }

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
