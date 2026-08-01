const fs = require("fs");
const path = require("path");

const RAW_PATH = path.resolve(__dirname, "..", "data", "rosario-osm-raw.json");
const OUT_PATH = path.resolve(__dirname, "..", "data", "rosario-graph.json");

const raw = JSON.parse(fs.readFileSync(RAW_PATH, "utf-8"));

const nodePos = new Map();
for (const el of raw.elements) {
  if (el.type === "node") nodePos.set(el.id, { lat: el.lat, lng: el.lon });
}

const ways = raw.elements.filter((e) => e.type === "way" && e.tags?.highway);

const refCount = new Map();
for (const way of ways) {
  for (const id of way.nodes) refCount.set(id, (refCount.get(id) || 0) + 1);
}

const vertexIds = new Set();
for (const way of ways) {
  way.nodes.forEach((id, i) => {
    const isEndpoint = i === 0 || i === way.nodes.length - 1;
    const isShared = (refCount.get(id) || 0) >= 2;
    if (isEndpoint || isShared) vertexIds.add(id);
  });
}

const namesByVertex = new Map();
function addName(vertexId, name) {
  if (!name) return;
  const set = namesByVertex.get(vertexId) ?? new Set();
  set.add(name);
  namesByVertex.set(vertexId, set);
}

// Calles "principales" (se muestran siempre, incluso con la ciudad entera a
// la vista) vs "menores" (residenciales: solo se muestran acercando el zoom,
// igual que hace el propio Google Maps con sus calles de barrio).
const MAJOR_TYPES = new Set(["primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link"]);
function tierFor(highway) {
  return MAJOR_TYPES.has(highway) ? "major" : "minor";
}

const neighbors = new Map();
const edgePaths = new Map();
const edgeTiers = new Map();

function addEdge(fromId, toId, path, tier) {
  if (fromId === toId) return;
  const key = `${fromId}->${toId}`;
  const revKey = `${toId}->${fromId}`;
  if (edgePaths.has(key) || edgePaths.has(revKey)) return;

  edgePaths.set(key, path);
  edgeTiers.set(key, tier);
  const nf = neighbors.get(fromId) ?? new Set();
  nf.add(toId);
  neighbors.set(fromId, nf);
  const nt = neighbors.get(toId) ?? new Set();
  nt.add(fromId);
  neighbors.set(toId, nt);
}

for (const way of ways) {
  const name = way.tags.name || way.tags.ref || null;
  const tier = tierFor(way.tags.highway);
  let segmentStart = 0;

  way.nodes.forEach((id, i) => {
    if (vertexIds.has(id)) addName(id, name);
  });

  for (let i = 1; i < way.nodes.length; i++) {
    if (!vertexIds.has(way.nodes[i])) continue;
    const fromId = way.nodes[segmentStart];
    const toId = way.nodes[i];
    if (vertexIds.has(fromId)) {
      const pathIds = way.nodes.slice(segmentStart, i + 1);
      const path = pathIds.map((nid) => nodePos.get(nid)).filter(Boolean);
      if (path.length >= 2) addEdge(String(fromId), String(toId), path, tier);
    }
    segmentStart = i;
  }
}

const finalVertexIds = Array.from(vertexIds).filter((id) => nodePos.has(id) && (neighbors.get(String(id))?.size ?? 0) > 0);

const nodes = finalVertexIds.map((id) => {
  const names = Array.from(namesByVertex.get(id) ?? []).filter(Boolean);
  return {
    id: String(id),
    position: nodePos.get(id),
    streetNames: names,
    neighbors: Array.from(neighbors.get(String(id)) ?? []).map(String),
  };
});

// Se queda solo con la componente conexa mas grande, para que el pathfinding
// (BFS) siempre pueda encontrar un camino entre dos direcciones cualquiera.
const byId = new Map(nodes.map((n) => [n.id, n]));
const visited = new Set();
let largestComponent = [];
for (const node of nodes) {
  if (visited.has(node.id)) continue;
  const queue = [node.id];
  visited.add(node.id);
  const component = [];
  while (queue.length > 0) {
    const current = queue.shift();
    component.push(current);
    for (const neighborId of byId.get(current).neighbors) {
      if (!visited.has(neighborId)) {
        visited.add(neighborId);
        queue.push(neighborId);
      }
    }
  }
  if (component.length > largestComponent.length) largestComponent = component;
}

const keepIds = new Set(largestComponent);
const finalNodes = nodes
  .filter((n) => keepIds.has(n.id))
  .map((n) => ({ ...n, neighbors: n.neighbors.filter((nb) => keepIds.has(nb)) }));

const edges = Array.from(edgePaths.entries())
  .map(([key, path]) => {
    const [from, to] = key.split("->");
    return { from, to, path, tier: edgeTiers.get(key) };
  })
  .filter((e) => keepIds.has(e.from) && keepIds.has(e.to));

console.log("nodes:", finalNodes.length, "edges:", edges.length, "(descartados", nodes.length - finalNodes.length, "nodos sueltos)");

fs.writeFileSync(OUT_PATH, JSON.stringify({ nodes: finalNodes, edges }));
console.log("wrote", OUT_PATH);
