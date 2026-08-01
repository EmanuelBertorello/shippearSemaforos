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
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from "@angular/material/autocomplete";
import { BackendService } from "../services/backend.service";
import { VehicleType } from "../models/types";

const TYPE_LABEL: Record<VehicleType, string> = {
  ambulancia: "Ambulancia",
  policia: "Patrullero",
  bomberos: "Autobomba",
};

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
    MatAutocompleteModule,
  ],
  templateUrl: "./dashboard.component.html",
  styleUrl: "./dashboard.component.scss",
})
export class DashboardComponent {
  backend = inject(BackendService);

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
  readonly addressQuery = signal("");
  readonly selectedAddressId = signal<string | null>(null);
  readonly dispatchFeedback = signal<string | null>(null);

  readonly filteredAddresses = computed(() => {
    const query = this.addressQuery().trim().toLowerCase();
    const all = this.backend.addresses();
    const pool = query.length === 0 ? all : all.filter((a) => a.label.toLowerCase().includes(query));
    return pool.slice(0, 25);
  });

  readonly availableForDispatch = computed(() => this.vehicles().filter((v) => v.type === this.dispatchType() && v.status === "patrulla").length);

  constructor() {
    effect(() => {
      const result = this.backend.lastDispatchResult();
      if (!result) return;
      const vehicle = result.vehicleId ? this.vehicles().find((v) => v.id === result.vehicleId) : null;
      this.dispatchFeedback.set(
        result.ok ? `${vehicle?.label ?? "Unidad"} despachada · sincronizando semáforos en su camino` : `No se pudo despachar: ${result.reason}`
      );
    });
  }

  force(vehicleId: string): void {
    this.backend.forceUrgencia(vehicleId);
  }

  selectAddress(event: MatAutocompleteSelectedEvent): void {
    const nodeId = event.option.value as string;
    this.selectedAddressId.set(nodeId);
    const address = this.backend.addresses().find((a) => a.nodeId === nodeId);
    this.addressQuery.set(address?.label ?? "");
  }

  onAddressInput(value: string): void {
    this.addressQuery.set(value);
    this.selectedAddressId.set(null);
  }

  submitDispatch(): void {
    const nodeId = this.selectedAddressId();
    if (!nodeId) return;
    this.dispatchFeedback.set(null);
    this.backend.dispatchVehicle(this.dispatchType(), nodeId);
    this.selectedAddressId.set(null);
    this.addressQuery.set("");
  }

  formatDuration(startedAt: number, endedAt: number | null): string {
    const end = endedAt ?? Date.now();
    return `${Math.round((end - startedAt) / 1000)}s`;
  }
}
