import { GraphNode, TrafficLight } from "./types";

const MIN_CYCLE_MS = 7000;
const MAX_CYCLE_MS = 11000;

function randomCycleDuration(): number {
  return MIN_CYCLE_MS + Math.random() * (MAX_CYCLE_MS - MIN_CYCLE_MS);
}

export function initTrafficLights(nodes: Map<string, GraphNode>): Map<string, TrafficLight> {
  const lights = new Map<string, TrafficLight>();
  let i = 0;
  for (const node of nodes.values()) {
    lights.set(node.id, {
      nodeId: node.id,
      // arrancan alternados para que no todos cambien juntos
      state: i % 2 === 0 ? "verde" : "rojo",
      overridden: false,
      overriddenBy: null,
      lastSwitchAt: Date.now() - Math.random() * MIN_CYCLE_MS,
      cycleDurationMs: randomCycleDuration(),
    });
    i++;
  }
  return lights;
}

/** Avanza el ciclo automatico de los semaforos que no estan overrideados por una urgencia. */
export function tickTrafficLights(lights: Map<string, TrafficLight>, now: number): void {
  for (const light of lights.values()) {
    if (light.overridden) continue;
    if (now - light.lastSwitchAt >= light.cycleDurationMs) {
      light.state = light.state === "verde" ? "rojo" : "verde";
      light.lastSwitchAt = now;
      light.cycleDurationMs = randomCycleDuration();
    }
  }
}

export function overrideGreen(lights: Map<string, TrafficLight>, nodeId: string, vehicleId: string): void {
  const light = lights.get(nodeId);
  if (!light) return;
  light.overridden = true;
  light.overriddenBy = vehicleId;
  light.state = "verde";
}

/** Libera el override de un nodo solo si pertenece al vehiculo indicado. */
export function releaseOverride(lights: Map<string, TrafficLight>, nodeId: string, vehicleId: string): void {
  const light = lights.get(nodeId);
  if (!light || light.overriddenBy !== vehicleId) return;
  light.overridden = false;
  light.overriddenBy = null;
  light.lastSwitchAt = Date.now();
  light.cycleDurationMs = randomCycleDuration();
}

/** Libera todos los overrides que pertenezcan a un vehiculo (al terminar su urgencia). */
export function releaseAllForVehicle(lights: Map<string, TrafficLight>, vehicleId: string): void {
  for (const light of lights.values()) {
    if (light.overriddenBy === vehicleId) {
      light.overridden = false;
      light.overriddenBy = null;
      light.lastSwitchAt = Date.now();
      light.cycleDurationMs = randomCycleDuration();
    }
  }
}
