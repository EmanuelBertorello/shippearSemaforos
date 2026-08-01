import { Component, computed, inject } from "@angular/core";
import { CommonModule } from "@angular/common";
import { MatCardModule } from "@angular/material/card";
import { MatIconModule } from "@angular/material/icon";
import { MatButtonModule } from "@angular/material/button";
import { BackendService } from "../services/backend.service";
import { VehicleType } from "../models/types";

const TYPE_LABEL: Record<VehicleType, string> = {
  ambulancia: "Ambulancia",
  policia: "Patrullero",
  bomberos: "Autobomba",
};

@Component({
  selector: "app-urgencia-card",
  standalone: true,
  imports: [CommonModule, MatCardModule, MatIconModule, MatButtonModule],
  templateUrl: "./urgencia-card.component.html",
  styleUrl: "./urgencia-card.component.scss",
})
export class UrgenciaCardComponent {
  private backend = inject(BackendService);
  readonly typeLabel = TYPE_LABEL;

  readonly vehicle = this.backend.selectedVehicle;

  readonly destinationLabel = computed(() => {
    const v = this.vehicle();
    if (!v?.destinationNodeId) return null;
    const node = this.backend.nodesById().get(v.destinationNodeId);
    return node?.label ?? (node?.streetNames?.join(" y ") || null);
  });

  readonly blocksRemaining = computed(() => {
    const v = this.vehicle();
    if (!v) return 0;
    return v.predictedPathNodeIds.length + (v.route?.length ?? 0);
  });

  readonly elapsedSeconds = computed(() => {
    const v = this.vehicle();
    if (!v?.urgenciaStartedAt) return 0;
    return Math.round((Date.now() - v.urgenciaStartedAt) / 1000);
  });

  close(): void {
    this.backend.selectVehicle(null);
  }
}
