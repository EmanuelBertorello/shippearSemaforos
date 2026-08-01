import { GraphNode, LatLng } from "../models/types";

/**
 * Geocoder INTERNO (sin Google): resuelve "calle + altura" contra el grafo de
 * calles real (OSM) que ya tenemos cargado en memoria.
 *
 * El grafo solo tiene esquinas (cruces de calles) con nombres reales, pero NO
 * numeros de puerta. Para estimar la altura usamos la convencion de numeracion
 * argentina de ~100 numeros por cuadra: se ordenan las esquinas de la calle a
 * lo largo de su eje y se asume que la numeracion arranca desde el extremo mas
 * cercano al centro/rio de Rosario (numeros bajos) y crece hacia afuera.
 */

/** Referencia de "numeros bajos": centro historico de Rosario (Monumento a la Bandera). */
const DOWNTOWN_REF: LatLng = { lat: -32.9476, lng: -60.6303 };

const METERS_PER_DEG_LAT = 111320;

export interface GeocodeMatch {
  nodeId: string;
  /** Etiqueta legible de la esquina resuelta (calle y calle transversal). */
  label: string;
  /** Nombre canonico de la calle que se matcheo. */
  matchedStreet: string;
  /** true si la calle se encontro pero tiene una sola esquina mapeada (altura ignorada). */
  approximate: boolean;
}

/** Normaliza para comparar: minusculas, sin tildes, sin puntuacion, sin prefijos de tipo de via. */
function normalize(text: string): string {
  let s = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // saca tildes
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // saca prefijos de tipo de via para que "oroño" matchee "Bulevar Nicasio Oroño", etc.
  s = s.replace(/^(avenida|av|bulevar|bv|blvd|pasaje|pje|calle|diagonal|diag|dr|doctor|gral|general)\s+/i, "").trim();
  return s;
}

function distanceMeters(a: LatLng, b: LatLng): number {
  const metersPerDegLng = METERS_PER_DEG_LAT * Math.cos((a.lat * Math.PI) / 180);
  const dLat = (b.lat - a.lat) * METERS_PER_DEG_LAT;
  const dLng = (b.lng - a.lng) * metersPerDegLng;
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

/** Elige el nombre de calle canonico que mejor matchea la consulta del operador. */
function resolveStreetName(nodes: Map<string, GraphNode>, query: string): string | null {
  const q = normalize(query);
  if (!q) return null;

  // score: 3 = igualdad exacta, 2 = empieza con, 1 = contiene (en cualquier direccion)
  const scores = new Map<string, { score: number; canonical: string }>();

  for (const node of nodes.values()) {
    for (const name of node.streetNames) {
      const n = normalize(name);
      if (!n) continue;
      let score = 0;
      if (n === q) score = 3;
      else if (n.startsWith(q) || q.startsWith(n)) score = 2;
      else if (n.includes(q) || q.includes(n)) score = 1;
      if (score === 0) continue;

      const prev = scores.get(name);
      if (!prev || score > prev.score) scores.set(name, { score, canonical: name });
    }
  }

  if (scores.size === 0) return null;

  let best: { score: number; canonical: string } | null = null;
  for (const entry of scores.values()) {
    if (!best || entry.score > best.score) best = entry;
  }
  return best?.canonical ?? null;
}

/** Ordena las esquinas de una calle a lo largo de su eje principal (proyeccion sobre la direccion de la calle). */
function orderAlongStreet(streetNodes: GraphNode[]): GraphNode[] {
  if (streetNodes.length <= 2) return [...streetNodes];

  // eje = par de esquinas mas alejadas entre si
  let a = streetNodes[0];
  let b = streetNodes[1];
  let maxDist = -1;
  for (let i = 0; i < streetNodes.length; i++) {
    for (let j = i + 1; j < streetNodes.length; j++) {
      const d = distanceMeters(streetNodes[i].position, streetNodes[j].position);
      if (d > maxDist) {
        maxDist = d;
        a = streetNodes[i];
        b = streetNodes[j];
      }
    }
  }

  const dirLat = b.position.lat - a.position.lat;
  const dirLng = b.position.lng - a.position.lng;

  const projection = (n: GraphNode) => (n.position.lat - a.position.lat) * dirLat + (n.position.lng - a.position.lng) * dirLng;

  return [...streetNodes].sort((x, y) => projection(x) - projection(y));
}

function labelFor(node: GraphNode): string {
  return node.label ?? (node.streetNames.join(" y ") || `Intersección ${node.id}`);
}

/**
 * Resuelve una direccion "calle + altura" a la esquina mapeada mas plausible.
 * Devuelve null si la calle no existe en el grafo.
 */
export function geocodeAddressInternal(nodes: Map<string, GraphNode>, street: string, streetNumber: string): GeocodeMatch | null {
  const canonical = resolveStreetName(nodes, street);
  if (!canonical) return null;

  const streetNodes = Array.from(nodes.values()).filter((n) => n.streetNames.includes(canonical));
  if (streetNodes.length === 0) return null;

  if (streetNodes.length === 1) {
    const only = streetNodes[0];
    return { nodeId: only.id, label: labelFor(only), matchedStreet: canonical, approximate: true };
  }

  let ordered = orderAlongStreet(streetNodes);

  // el extremo mas cercano al centro/rio es la "altura baja" (numeros chicos).
  const startNear = distanceMeters(ordered[0].position, DOWNTOWN_REF);
  const endNear = distanceMeters(ordered[ordered.length - 1].position, DOWNTOWN_REF);
  if (endNear < startNear) ordered = ordered.reverse();

  const num = parseInt(streetNumber.replace(/\D/g, ""), 10);
  const blockIndex = Number.isFinite(num) ? Math.round(num / 100) : 0;
  const clamped = Math.max(0, Math.min(ordered.length - 1, blockIndex));

  const target = ordered[clamped];
  return { nodeId: target.id, label: labelFor(target), matchedStreet: canonical, approximate: false };
}
