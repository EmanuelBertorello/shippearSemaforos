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

/** Pin de destino para el punto de una urgencia despachada. */
export function destinationPinIcon(): google.maps.Icon {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="38" viewBox="0 0 28 38">
    <path d="M14 0C6.3 0 0 6.3 0 14c0 10.5 14 24 14 24s14-13.5 14-24C28 6.3 21.7 0 14 0z" fill="#ff1744" stroke="#1b1f27" stroke-width="1.5"/>
    <circle cx="14" cy="14" r="5.5" fill="#1b1f27"/>
  </svg>`;
  return {
    url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
    scaledSize: new google.maps.Size(28, 38),
    anchor: new google.maps.Point(14, 38),
  };
}
