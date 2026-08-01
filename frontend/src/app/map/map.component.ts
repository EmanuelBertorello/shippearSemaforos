import { Component, computed, effect, inject } from "@angular/core";
import { CommonModule } from "@angular/common";
import { GoogleMapsModule } from "@angular/google-maps";
import { BackendService } from "../services/backend.service";
import { destinationPinIcon, hospitalIcon, trafficLightIcon, vehicleIcon, vehicleLabel } from "./marker-icons";
import { UrgenciaCardComponent } from "../urgencia-card/urgencia-card.component";
import { GraphEdge, LatLng, TrafficLight } from "../models/types";

interface StreetHalf {
  id: string;
  nodeId: string;
  path: LatLng[];
  tier: "major" | "minor";
}

const COLOR_VERDE = "#2f8c7a"; // vital teal
const COLOR_ROJO = "#e2607a"; // pulse coral
const COLOR_SYNC = "#d9a350"; // amber — ola verde sincronizada

// Igual que hace el propio Google Maps: las calles chicas (residenciales)
// recien se pintan cuando estas suficientemente cerca; las principales
// (avenidas) se ven siempre. Evita saturar la vista de la ciudad completa.
const MINOR_STREET_MIN_ZOOM = 15;

function distanceMeters(a: LatLng, b: LatLng): number {
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((a.lat * Math.PI) / 180);
  const dLat = (b.lat - a.lat) * metersPerDegLat;
  const dLng = (b.lng - a.lng) * metersPerDegLng;
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

/** Parte una poligonal real en dos mitades por distancia (no por cantidad de puntos), para colorear cada mitad segun el semaforo de cada punta. */
function splitPathAtMidpoint(path: LatLng[]): [LatLng[], LatLng[]] {
  if (path.length < 2) return [path, path];

  const total = path.reduce((sum, p, i) => (i === 0 ? 0 : sum + distanceMeters(path[i - 1], p)), 0);
  const half = total / 2;

  let covered = 0;
  for (let i = 1; i < path.length; i++) {
    const segLen = distanceMeters(path[i - 1], path[i]);
    if (covered + segLen >= half) {
      const t = segLen === 0 ? 0 : (half - covered) / segLen;
      const mid: LatLng = {
        lat: path[i - 1].lat + (path[i].lat - path[i - 1].lat) * t,
        lng: path[i - 1].lng + (path[i].lng - path[i - 1].lng) * t,
      };
      return [[...path.slice(0, i), mid], [mid, ...path.slice(i)]];
    }
    covered += segLen;
  }

  return [path, [path[path.length - 1]]];
}

@Component({
  selector: "app-map",
  standalone: true,
  imports: [CommonModule, GoogleMapsModule, UrgenciaCardComponent],
  templateUrl: "./map.component.html",
  styleUrl: "./map.component.scss",
})
export class MapComponent {
  private backend = inject(BackendService);

  readonly mapOptions: google.maps.MapOptions = {
    disableDefaultUI: true,
    zoomControl: true,
    styles: PASTEL_MAP_STYLE,
  };

  readonly zoom = 12;

  readonly center = computed<LatLng>(() => this.backend.grid()?.center ?? { lat: -32.9468, lng: -60.6393 });

  // Solo se muestran markers para los semaforos sincronizados por una
  // urgencia (los demas se representan pintando la calle, para que el mapa
  // no se sature de puntitos con miles de semaforos).
  readonly syncedLightMarkers = computed(() => {
    const nodes = this.backend.nodesById();
    const lights = this.backend.trafficLightsById();
    return Array.from(lights.values())
      .filter((l) => l.overridden)
      .map((light) => {
        const node = nodes.get(light.nodeId);
        if (!node) return null;
        return { id: light.nodeId, position: node.position, icon: trafficLightIcon(light) };
      })
      .filter((m): m is { id: string; position: LatLng; icon: google.maps.Icon } => m !== null);
  });

  // Hospitales de la ciudad como referencia fija (destino del reruteo de ambulancias).
  readonly hospitalMarkers = computed(() => {
    const icon = hospitalIcon();
    return this.backend.hospitals().map((h) => ({
      id: `hosp-${h.nodeId}`,
      position: h.position,
      icon,
      title: h.name,
    }));
  });

  readonly vehicleMarkers = computed(() => {
    const vehicles = this.backend.renderedVehicles();
    return vehicles.map((v) => ({
      id: v.id,
      position: v.position,
      icon: vehicleIcon(v.type, v.status),
      label: vehicleLabel(v.type, v.status),
      title: `${v.label} · ${Math.round(v.speedKmh)} km/h${v.status === "urgencia" ? " · EN URGENCIA" : ""}`,
    }));
  });

  // Pin en la direccion destino de cada urgencia despachada (mientras dura).
  readonly destinationMarkers = computed(() => {
    const nodes = this.backend.nodesById();
    const vehicles = this.backend.state()?.vehicles ?? [];
    const icon = destinationPinIcon();
    return vehicles
      .filter((v) => v.status === "urgencia" && v.destinationNodeId)
      .map((v) => {
        const node = nodes.get(v.destinationNodeId!);
        if (!node) return null;
        const title = v.dispatchPhase === "toHospital" ? `${v.label} → ${v.hospitalName ?? "hospital"}` : `Destino de ${v.label}`;
        return { id: `dest-${v.id}`, position: node.position, icon, title };
      })
      .filter((m): m is { id: string; position: LatLng; icon: google.maps.Icon; title: string } => m !== null);
  });

  readonly urgenciaPolylines = computed(() => {
    const nodes = this.backend.nodesById();
    const vehicles = this.backend.state()?.vehicles ?? [];
    return vehicles
      .filter((v) => v.status === "urgencia")
      .map((v) => {
        const path: LatLng[] = [v.position, ...v.predictedPathNodeIds.map((id) => nodes.get(id)?.position).filter((p): p is LatLng => !!p)];
        return { id: v.id, path };
      });
  });

  readonly polylineOptions: google.maps.PolylineOptions = {
    strokeColor: "#e2607a",
    strokeOpacity: 0.85,
    strokeWeight: 4,
  };

  // Capa unica y liviana de Google Maps para pintar todas las calles de
  // verde/rojo segun su semaforo, en vez de cientos de objetos Polyline sueltos.
  private dataLayer: google.maps.Data | null = null;
  private featuresByNode = new Map<string, google.maps.Data.Feature[]>();
  private lastColorByNode = new Map<string, string>();
  private minorStreetsVisible = false;

  constructor() {
    effect(() => {
      const grid = this.backend.grid();
      if (grid && this.dataLayer) this.buildStreetFeatures(grid.edges);
    });

    effect(() => {
      // al conectar: pintar todo con el snapshot completo
      const snapshot = this.backend.trafficLightsById();
      if (snapshot.size > 0 && this.lastColorByNode.size === 0) {
        this.updateStreetColors(Array.from(snapshot.values()));
      }
    });

    effect(() => {
      // en cada tick: solo repintar lo que cambio
      const changed = this.backend.state()?.trafficLightsChanged;
      if (changed && changed.length > 0) this.updateStreetColors(changed);
    });
  }

  onMapReady(map: google.maps.Map): void {
    this.minorStreetsVisible = (map.getZoom() ?? this.zoom) >= MINOR_STREET_MIN_ZOOM;

    this.dataLayer = new google.maps.Data({ map });
    this.dataLayer.setStyle((feature) => {
      const isMinor = feature.getProperty("tier") === "minor";
      const opacity = isMinor && !this.minorStreetsVisible ? 0 : (feature.getProperty("opacity") as number) ?? 0.4;
      return {
        strokeColor: feature.getProperty("color") as string,
        strokeWeight: (feature.getProperty("weight") as number) ?? 3,
        strokeOpacity: opacity,
        clickable: false,
        zIndex: 1,
      };
    });

    map.addListener("zoom_changed", () => {
      const shouldShowMinor = (map.getZoom() ?? this.zoom) >= MINOR_STREET_MIN_ZOOM;
      if (shouldShowMinor === this.minorStreetsVisible) return;
      this.minorStreetsVisible = shouldShowMinor;
      // reasignar la funcion de estilo fuerza a la capa a re-evaluar todas las features
      const style = this.dataLayer!.getStyle();
      this.dataLayer!.setStyle(style);
    });

    const grid = this.backend.grid();
    if (grid) this.buildStreetFeatures(grid.edges);
  }

  /** Dibuja la poligonal REAL de cada calle (OSM), partida al medio para poder
   * colorear cada mitad segun el semaforo de la esquina mas cercana. */
  private buildStreetFeatures(edges: GraphEdge[]): void {
    if (!this.dataLayer) return;
    this.dataLayer.forEach((f) => this.dataLayer!.remove(f));
    this.featuresByNode.clear();
    this.lastColorByNode.clear();

    const halves: StreetHalf[] = [];
    for (const edge of edges) {
      const [fromHalf, toHalf] = splitPathAtMidpoint(edge.path);
      halves.push({ id: `${edge.from}->${edge.to}:a`, nodeId: edge.from, path: fromHalf, tier: edge.tier });
      halves.push({ id: `${edge.from}->${edge.to}:b`, nodeId: edge.to, path: toHalf, tier: edge.tier });
    }

    for (const half of halves) {
      if (half.path.length < 2) continue;
      const feature = new google.maps.Data.Feature({
        geometry: new google.maps.Data.LineString(half.path),
        properties: { color: COLOR_ROJO, weight: 3, opacity: 0.4, tier: half.tier },
        id: half.id,
      });
      this.dataLayer.add(feature);
      const list = this.featuresByNode.get(half.nodeId) ?? [];
      list.push(feature);
      this.featuresByNode.set(half.nodeId, list);
    }
  }

  private updateStreetColors(lights: TrafficLight[]): void {
    if (!this.dataLayer) return;
    for (const light of lights) {
      const color = light.overridden ? COLOR_SYNC : light.state === "verde" ? COLOR_VERDE : COLOR_ROJO;
      if (this.lastColorByNode.get(light.nodeId) === color) continue;
      this.lastColorByNode.set(light.nodeId, color);

      const features = this.featuresByNode.get(light.nodeId);
      if (!features) continue;
      for (const feature of features) {
        feature.setProperty("color", color);
        feature.setProperty("weight", light.overridden ? 5 : 3);
        feature.setProperty("opacity", light.overridden ? 0.75 : 0.4);
      }
    }
  }

  trackById(_index: number, item: { id: string }): string {
    return item.id;
  }

  selectVehicle(vehicleId: string): void {
    this.backend.selectVehicle(vehicleId);
  }

  deselect(): void {
    this.backend.selectVehicle(null);
  }
}

const PASTEL_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#eef6f2" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#eef6f2" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#8ba39c" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#dfeae4" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#e3f0e9" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#cfe3ee" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#f4f9f6" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];
