# Rosario Semáforos Inteligentes — Backend

Backend en Node.js + TypeScript que simula, en tiempo real, semáforos, ambulancias, patrulleros y autobombas moviéndose sobre una grilla de calles del microcentro de Rosario. Cuando una ambulancia entra en **urgencia** (velocidad > 40 km/h), el motor sincroniza en verde los semáforos de las 3 cuadras que tiene por delante, prediciendo su rumbo con una heurística basada en el ángulo de giro en cada esquina.

Este documento es el contrato de API para integrar cualquier frontend (mapa, dashboard, lo que sea) contra este backend.

## Cómo correr el backend

```bash
cd backend
npm install
npm run dev      # http://localhost:3000, con recarga automática
```

No requiere variables de entorno para funcionar. El puerto se puede cambiar con `PORT` (`PORT=4000 npm run dev`).

### Persistencia del historial (Firebase)

El backend intenta persistir cada urgencia atendida en Firestore (proyecto `semaforos-5d6d6`, config ya embebida en `backend/src/firebaseConfig.ts`). **Si Firestore todavía no existe** en ese proyecto, el backend cae automáticamente a un historial en memoria (se pierde al reiniciar el server) — no hace falta ningún cambio de código, ni rompe nada.

Para activar la persistencia real: Firebase Console → proyecto `semaforos-5d6d6` → **Firestore Database** → "Crear base de datos" (modo de prueba alcanza para la demo). Una vez creada, el backend empieza a escribir solo, sin reiniciar nada.

## Modelo de datos

```ts
type LatLng = { lat: number; lng: number };

type VehicleType = "ambulancia" | "policia" | "bomberos";
type TrafficLightState = "verde" | "rojo";
type VehicleStatus = "patrulla" | "urgencia";

interface TrafficLight {
  nodeId: string;            // referencia a un nodo devuelto por /api/grid
  state: "verde" | "rojo";
  overridden: boolean;       // true = forzado en verde por una urgencia
  overriddenBy: string | null; // id del vehiculo que lo esta usando, si aplica
  lastSwitchAt: number;      // epoch ms
  cycleDurationMs: number;
}

interface Vehicle {
  id: string;                // "amb-1", "pol-1", "bom-1", etc.
  label: string;              // "Ambulancia 101"
  type: VehicleType;
  currentNodeId: string;
  targetNodeId: string;
  progress: number;           // 0..1 a lo largo de la arista actual
  speedKmh: number;
  bearingDeg: number;         // 0 = norte, 90 = este
  position: LatLng;           // posicion interpolada, lista para pintar en el mapa
  status: VehicleStatus;
  urgenciaStartedAt: number | null;
  predictedPathNodeIds: string[]; // los nodos (hasta 3) sincronizados en verde para esta urgencia
}

interface SimulationState {
  serverTime: number;
  trafficLights: TrafficLight[];
  vehicles: Vehicle[];
  activeUrgencias: number;
  syncedTrafficLights: number;
}

interface UrgenciaEvent {
  vehicleId: string;
  vehicleLabel: string;
  startedAt: number;
  endedAt: number | null;
  pathNodeIds: string[];      // union de todos los nodos que se sincronizaron durante esa urgencia
}
```

## REST

### `GET /api/health`
Chequeo simple. `{ ok: true, service: "rosario-semaforos-backend" }`

### `GET /api/grid`
Datos **estáticos** (pedirlos una sola vez al cargar la app, no cambian). Trae las posiciones reales de cada intersección/semáforo — necesarios para dibujar el mapa, porque el estado en vivo (`simulationState`) solo manda `nodeId`, no lat/lng.

```json
{
  "center": { "lat": -32.9439, "lng": -60.6363 },
  "urgenciaSpeedThresholdKmh": 40,
  "nodes": [
    {
      "id": "n0_0",
      "position": { "lat": -32.9468, "lng": -60.6393 },
      "streetNS": "Corrientes",
      "streetEW": "Av. Pellegrini",
      "neighbors": ["n1_0", "n0_1"]
    }
  ]
}
```

Es una grilla de 6x6 (36 intersecciones = 36 semáforos), calles reales del microcentro de Rosario. Guardá esto en un `Map<nodeId, node>` en el frontend para poder ubicar cada semáforo y cada vehículo (los vehículos ya vienen con `position` propia).

### `GET /api/history`
Últimas urgencias atendidas (más reciente primero), `UrgenciaEvent[]`. Útil para un panel de "historial".

## WebSocket (Socket.io)

Conectar a `http://localhost:3000` con `socket.io-client`.

### Servidor → cliente

**`simulationState`** — se emite ~1 vez por segundo con el `SimulationState` completo (todos los semáforos y vehículos, no deltas). Es la única fuente de verdad del estado en vivo.

Sugerencia de integración: como el tick es cada ~1s, para que el movimiento no se vea "a saltos" en el mapa, interpolá la posición de cada vehículo entre el valor anterior y el nuevo usando `requestAnimationFrame` durante ese segundo, en vez de tele-transportar el marker.

### Cliente → servidor

**`forceUrgencia`** — payload: `vehicleId: string` (tiene que ser un id de tipo `"ambulancia"`, ej. `"amb-1"`). Fuerza a esa ambulancia a entrar en modo urgencia ya mismo, útil para controlar la demo en vivo en vez de esperar a que se dispare sola. El servidor responde con:

**`forceUrgenciaResult`** — `{ vehicleId: string, ok: boolean }` (`ok: false` si el vehículo no existe, no es ambulancia, o ya está en urgencia).

## Cómo interpretar una "urgencia" en el frontend

1. `vehicle.status === "urgencia"` → resaltar ese vehículo (ej. glow/pulso) y mostrarlo más rápido (`speedKmh` sube a ~58).
2. `vehicle.predictedPathNodeIds` → hasta 3 `nodeId` por delante del vehículo, en orden. Podés dibujar una polyline uniendo `vehicle.position` → posiciones de esos nodos (usando `/api/grid` para resolver lat/lng).
3. Los semáforos en ese camino tienen `trafficLight.overridden === true` y `trafficLight.overriddenBy === vehicle.id` → pintalos distinto de un verde normal (ej. verde con borde/glow) para mostrar que están "sincronizados para la ambulancia".
4. La ventana se desliza sola: a medida que el vehículo cruza una esquina, el nodo que quedó atrás vuelve a su ciclo normal (`overridden: false`) y aparece uno nuevo adelante — no hace falta que el frontend haga nada, solo repintar en cada `simulationState`.
5. La urgencia dura ~24s y termina sola (`status` vuelve a `"patrulla"`), o se puede disparar otra con `forceUrgencia` en cualquier momento (también hay una chance automática y aleatoria por segundo, así que en una demo corriendo sola ya vas a ver urgencias sin tocar nada).

## Flota fija (siempre los mismos 8 vehículos)

| id | label | tipo |
|---|---|---|
| amb-1 | Ambulancia 101 | ambulancia |
| amb-2 | Ambulancia 102 | ambulancia |
| amb-3 | Ambulancia 103 | ambulancia |
| pol-1 | Patrullero 12 | policia |
| pol-2 | Patrullero 27 | policia |
| pol-3 | Patrullero 34 | policia |
| bom-1 | Autobomba 3 | bomberos |
| bom-2 | Autobomba 7 | bomberos |

Solo las `ambulancia` pueden entrar en urgencia; policía y bomberos solo patrullan (random walk sobre la grilla) y sirven para poblar el mapa.

## Notas de diseño (por si hace falta explicar el "por qué")

- La red de calles es una grilla simplificada de 6x6, no calles reales ruteadas — está anclada con coordenadas GPS reales cerca de Plaza 25 de Mayo y nombrada con calles reales del microcentro (Corrientes, San Luis, San Juan, Mitre, Santa Fe, Córdoba / Av. Pellegrini, Presidente Roca, Urquiza, Dorrego, San Lorenzo, Moreno), pensado para que la demo se vea creíble sin depender de una API de ruteo real.
- La predicción de dirección es una heurística determinística (no ML): en cada esquina, prioriza "seguir derecho" (el vecino cuyo rumbo se aleja menos del rumbo actual) por sobre doblar.
