import { Component, computed, effect, inject } from "@angular/core";
import { CommonModule } from "@angular/common";
import { GoogleMapsModule } from "@angular/google-maps";
import { BackendService } from "../services/backend.service";
import { trafficLightIcon, vehicleIcon, vehicleLabel } from "./marker-icons";
import { LatLng, TrafficLight } from "../models/types";

interface StreetSegment {
  id: string;
  nodeId: string;
  path: LatLng[];
}

const COLOR_VERDE = "#3a8f5c";
const COLOR_ROJO = "#b1483f";
const COLOR_SYNC = "#e0b13a";

@Component({
  selector: "app-map",
  standalone: true,
  imports: [CommonModule, GoogleMapsModule],
  templateUrl: "./map.component.html",
  styleUrl: "./map.component.scss",
})
export class MapComponent {
  private backend = inject(BackendService);

  readonly mapOptions: google.maps.MapOptions = {
    disableDefaultUI: true,
    zoomControl: true,
    styles: DARK_MAP_STYLE,
  };

  readonly zoom = 13;

  readonly center = computed<LatLng>(() => this.backend.grid()?.center ?? { lat: -32.9468, lng: -60.6393 });

  // Solo se muestran markers para los semaforos sincronizados por una
  // urgencia (los demas se representan pintando la calle, para que el mapa
  // no se sature de puntitos con cientos de semaforos).
  readonly syncedLightMarkers = computed(() => {
    const nodes = this.backend.nodesById();
    const lights = this.backend.state()?.trafficLights ?? [];
    return lights
      .filter((l) => l.overridden)
      .map((light) => {
        const node = nodes.get(light.nodeId);
        if (!node) return null;
        return { id: light.nodeId, position: node.position, icon: trafficLightIcon(light) };
      })
      .filter((m): m is { id: string; position: LatLng; icon: google.maps.Icon } => m !== null);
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
    strokeColor: "#ff1744",
    strokeOpacity: 0.85,
    strokeWeight: 4,
  };

  // Capa unica y liviana de Google Maps para pintar todas las calles de
  // verde/rojo segun su semaforo, en vez de cientos de objetos Polyline sueltos.
  private dataLayer: google.maps.Data | null = null;
  private featuresByNode = new Map<string, google.maps.Data.Feature[]>();
  private lastColorByNode = new Map<string, string>();

  constructor() {
    effect(() => {
      const grid = this.backend.grid();
      if (grid && this.dataLayer) this.buildStreetFeatures(grid.nodes);
    });

    effect(() => {
      const lights = this.backend.state()?.trafficLights;
      if (lights) this.updateStreetColors(lights);
    });
  }

  onMapReady(map: google.maps.Map): void {
    this.dataLayer = new google.maps.Data({ map });
    this.dataLayer.setStyle((feature) => ({
      strokeColor: feature.getProperty("color") as string,
      strokeWeight: (feature.getProperty("weight") as number) ?? 3,
      strokeOpacity: (feature.getProperty("opacity") as number) ?? 0.4,
      clickable: false,
      zIndex: 1,
    }));

    const grid = this.backend.grid();
    if (grid) this.buildStreetFeatures(grid.nodes);
  }

  private buildStreetFeatures(nodes: { id: string; position: LatLng; neighbors: string[] }[]): void {
    if (!this.dataLayer) return;
    this.dataLayer.forEach((f) => this.dataLayer!.remove(f));
    this.featuresByNode.clear();
    this.lastColorByNode.clear();

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const segments: StreetSegment[] = [];

    for (const node of nodes) {
      for (const neighborId of node.neighbors) {
        const neighbor = byId.get(neighborId);
        if (!neighbor) continue;
        const mid: LatLng = {
          lat: (node.position.lat + neighbor.position.lat) / 2,
          lng: (node.position.lng + neighbor.position.lng) / 2,
        };
        segments.push({ id: `${node.id}->${neighborId}`, nodeId: node.id, path: [node.position, mid] });
      }
    }

    for (const seg of segments) {
      const feature = new google.maps.Data.Feature({
        geometry: new google.maps.Data.LineString(seg.path),
        properties: { color: COLOR_ROJO, weight: 3, opacity: 0.4 },
        id: seg.id,
      });
      this.dataLayer.add(feature);
      const list = this.featuresByNode.get(seg.nodeId) ?? [];
      list.push(feature);
      this.featuresByNode.set(seg.nodeId, list);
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
}

const DARK_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#1b1f27" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#1b1f27" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#8a93a6" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#2a2f3a" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#31374a" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#12314f" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];
