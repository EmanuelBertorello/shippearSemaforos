import { TrafficLight, VehicleType, VehicleStatus } from "../models/types";

function svgIcon(svg: string, size: number): google.maps.Icon {
  return {
    url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
    scaledSize: new google.maps.Size(size, size),
    anchor: new google.maps.Point(size / 2, size / 2),
  };
}

export function trafficLightIcon(light: TrafficLight): google.maps.Icon {
  const fill = light.state === "verde" ? "#2ecc71" : "#e74c3c";
  const ring = light.overridden ? "#ffd60a" : "#1b1f27";
  const ringWidth = light.overridden ? 3 : 1.5;
  const size = light.overridden ? 20 : 14;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - ringWidth}" fill="${fill}" stroke="${ring}" stroke-width="${ringWidth}"/>
  </svg>`;
  return svgIcon(svg, size);
}

const VEHICLE_COLORS: Record<VehicleType, string> = {
  ambulancia: "#ffffff",
  policia: "#1d3557",
  bomberos: "#e85d04",
};

const VEHICLE_EMOJI: Record<VehicleType, string> = {
  ambulancia: "🚑",
  policia: "🚓",
  bomberos: "🚒",
};

export function vehicleIcon(type: VehicleType, status: VehicleStatus): google.maps.Icon {
  const urgencia = status === "urgencia";
  const size = urgencia ? 40 : 30;
  const fill = VEHICLE_COLORS[type];
  const ring = urgencia ? "#ff1744" : "#00000055";
  const ringWidth = urgencia ? 3 : 1.5;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - ringWidth}" fill="${fill}" stroke="${ring}" stroke-width="${ringWidth}"/>
  </svg>`;
  return svgIcon(svg, size);
}

export function vehicleLabel(type: VehicleType, status: VehicleStatus): google.maps.MarkerLabel {
  return {
    text: VEHICLE_EMOJI[type],
    fontSize: status === "urgencia" ? "20px" : "15px",
  };
}
