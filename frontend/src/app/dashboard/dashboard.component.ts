import { Component, computed, effect, inject, signal } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { MatCardModule } from "@angular/material/card";
import { MatButtonModule } from "@angular/material/button";
import { MatIconModule } from "@angular/material/icon";
import { MatChipsModule } from "@angular/material/chips";
import { MatButtonToggleModule } from "@angular/material/button-toggle";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { jsPDF } from "jspdf";
import { BackendService } from "../services/backend.service";
import { LatLng, VehicleType } from "../models/types";

const TYPE_LABEL: Record<VehicleType, string> = {
  ambulancia: "Ambulancia",
  policia: "Patrullero",
  bomberos: "Autobomba",
};

interface DispatchReport {
  type: VehicleType;
  vehicleLabel: string;
  address: string;
  position: LatLng | null;
  dispatchedAt: number;
}

const MAX_GEOCODE_DISTANCE_METERS = 400;

function distanceMeters(a: LatLng, b: LatLng): number {
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((a.lat * Math.PI) / 180);
  const dLat = (b.lat - a.lat) * metersPerDegLat;
  const dLng = (b.lng - a.lng) * metersPerDegLng;
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

@Component({
  selector: "app-dashboard",
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    MatChipsModule,
    MatButtonToggleModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: "./dashboard.component.html",
  styleUrl: "./dashboard.component.scss",
})
export class DashboardComponent {
  backend = inject(BackendService);
  private geocoder = new google.maps.Geocoder();

  readonly typeLabel = TYPE_LABEL;
  // Solo ambulancias y bomberos se pueden despachar a una urgencia; la
  // policia sigue patrullando el mapa pero no aparece en este selector.
  readonly vehicleTypes: VehicleType[] = ["ambulancia", "bomberos"];

  readonly vehicles = computed(() => this.backend.state()?.vehicles ?? []);
  readonly ambulancias = computed(() => this.vehicles().filter((v) => v.type === "ambulancia"));
  readonly otros = computed(() => this.vehicles().filter((v) => v.type !== "ambulancia"));
  readonly activeUrgencias = computed(() => this.backend.state()?.activeUrgencias ?? 0);
  readonly syncedTrafficLights = computed(() => this.backend.state()?.syncedTrafficLights ?? 0);
  readonly totalTrafficLights = computed(() => this.backend.state()?.totalTrafficLights ?? 0);
  readonly history = computed(() => this.backend.history().slice(0, 8));

  // --- Cargar urgencia ---
  readonly dispatchType = signal<VehicleType>("ambulancia");
  readonly streetQuery = signal("");
  readonly streetNumber = signal("");
  readonly geocoding = signal(false);
  readonly geocodeFeedback = signal<string | null>(null);
  readonly geocodeOk = signal(false);
  readonly selectedAddressId = signal<string | null>(null);
  readonly dispatchFeedback = signal<string | null>(null);
  readonly lastReport = signal<DispatchReport | null>(null);

  private pendingReport: Omit<DispatchReport, "vehicleLabel" | "dispatchedAt"> | null = null;

  readonly availableForDispatch = computed(() => this.vehicles().filter((v) => v.type === this.dispatchType() && v.status === "patrulla").length);
  readonly mapDataReady = computed(() => this.backend.nodesById().size > 0);

  constructor() {
    effect(() => {
      const result = this.backend.lastDispatchResult();
      if (!result) return;
      const vehicle = result.vehicleId ? this.vehicles().find((v) => v.id === result.vehicleId) : null;
      this.dispatchFeedback.set(
        result.ok ? `${vehicle?.label ?? "Unidad"} despachada · sincronizando semáforos en su camino` : `No se pudo despachar: ${result.reason}`
      );
      if (result.ok && this.pendingReport) {
        this.lastReport.set({
          ...this.pendingReport,
          vehicleLabel: vehicle?.label ?? "Unidad",
          dispatchedAt: Date.now(),
        });
        this.pendingReport = null;
      }
    });
  }

  force(vehicleId: string): void {
    this.backend.forceUrgencia(vehicleId);
  }

  onAddressFieldChange(): void {
    // cualquier edicion manual invalida la verificacion anterior
    this.selectedAddressId.set(null);
    this.geocodeOk.set(false);
    this.geocodeFeedback.set(null);
  }

  verifyAddress(): void {
    const street = this.streetQuery().trim();
    const number = this.streetNumber().trim();
    if (!street || !number) return;

    if (!this.mapDataReady()) {
      this.geocodeFeedback.set("Todavía se está cargando el mapa de calles. Esperá unos segundos e intentá de nuevo.");
      return;
    }

    this.geocoding.set(true);
    this.geocodeFeedback.set(null);
    this.geocodeOk.set(false);
    this.selectedAddressId.set(null);

    const query = `${street} ${number}, Rosario, Santa Fe, Argentina`;
    const bounds = this.backend.gridBounds();
    const geocodeRequest: google.maps.GeocoderRequest = {
      address: query,
      componentRestrictions: { country: "AR" },
      region: "ar",
      ...(bounds
        ? {
            bounds: new google.maps.LatLngBounds({ lat: bounds.south, lng: bounds.west }, { lat: bounds.north, lng: bounds.east }),
          }
        : {}),
    };

    this.geocoder.geocode(geocodeRequest, (results, status) => {
      this.geocoding.set(false);

      if (status !== "OK" || !results || results.length === 0) {
        this.geocodeFeedback.set(
          status === "ZERO_RESULTS"
            ? "No se encontró esa dirección. Revisá la calle y la altura."
            : `No se pudo verificar la dirección (${status}). Probá de nuevo.`
        );
        return;
      }

      const inRosario = results.find((r) => r.address_components.some((c) => c.long_name === "Rosario")) ?? results[0];
      const location = inRosario.geometry.location;
      const point: LatLng = { lat: location.lat(), lng: location.lng() };
      const nodes = this.backend.nodesById();

      let bestId: string | null = null;
      let bestDist = Infinity;
      for (const node of nodes.values()) {
        const d = distanceMeters(point, node.position);
        if (d < bestDist) {
          bestDist = d;
          bestId = node.id;
        }
      }

      if (!bestId) {
        this.geocodeFeedback.set("No hay calles mapeadas cerca de esa dirección.");
        return;
      }

      if (bestDist > MAX_GEOCODE_DISTANCE_METERS) {
        this.geocodeFeedback.set(
          `La dirección existe pero está a ${Math.round(bestDist)}m de la calle mapeada más cercana — puede no coincidir bien.`
        );
      } else {
        this.geocodeFeedback.set(`✓ ${inRosario.formatted_address}`);
      }

      this.selectedAddressId.set(bestId);
      this.geocodeOk.set(true);
    });
  }

  submitDispatch(): void {
    const nodeId = this.selectedAddressId();
    if (!nodeId) return;
    const node = this.backend.nodesById().get(nodeId);
    this.pendingReport = {
      type: this.dispatchType(),
      address: (this.geocodeFeedback() ?? "").replace(/^✓\s*/, "") || `${this.streetQuery()} ${this.streetNumber()}, Rosario`,
      position: node?.position ?? null,
    };
    this.dispatchFeedback.set(null);
    this.backend.dispatchVehicle(this.dispatchType(), nodeId);
    this.selectedAddressId.set(null);
    this.geocodeOk.set(false);
    this.geocodeFeedback.set(null);
    this.streetQuery.set("");
    this.streetNumber.set("");
  }

  downloadReport(): void {
    const report = this.lastReport();
    if (!report) return;

    const doc = new jsPDF();
    const date = new Date(report.dispatchedAt);
    const folio = report.dispatchedAt.toString().slice(-8);

    doc.setFillColor(47, 140, 122);
    doc.rect(0, 0, 210, 28, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("Rosario Semáforos Inteligentes", 14, 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text("Informe de despacho de urgencia", 14, 21);

    doc.setTextColor(30, 51, 47);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(`Folio #${folio}`, 14, 40);

    const rows: [string, string][] = [
      ["Tipo de unidad", TYPE_LABEL[report.type]],
      ["Unidad asignada", report.vehicleLabel],
      ["Dirección", report.address],
      ["Coordenadas", report.position ? `${report.position.lat.toFixed(5)}, ${report.position.lng.toFixed(5)}` : "No disponibles"],
      ["Fecha", date.toLocaleDateString("es-AR")],
      ["Hora de despacho", date.toLocaleTimeString("es-AR")],
    ];

    let y = 52;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    for (const [label, value] of rows) {
      doc.setTextColor(92, 113, 108);
      doc.text(label, 14, y);
      doc.setTextColor(30, 51, 47);
      doc.text(value, 70, y);
      doc.setDrawColor(207, 227, 218);
      doc.line(14, y + 3, 196, y + 3);
      y += 12;
    }

    doc.setTextColor(92, 113, 108);
    doc.setFontSize(9);
    doc.text("Generado automáticamente por el panel de despacho.", 14, y + 6);

    doc.save(`informe-urgencia-${folio}.pdf`);
  }

  formatDuration(startedAt: number, endedAt: number | null): string {
    const end = endedAt ?? Date.now();
    return `${Math.round((end - startedAt) / 1000)}s`;
  }
}
