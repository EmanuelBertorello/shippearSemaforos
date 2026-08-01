import express from "express";
import cors from "cors";
import compression from "compression";
import http from "http";
import { Server as SocketIOServer } from "socket.io";
import { SimulationEngine } from "./simulation/engine";
import { createHistoryStore } from "./history";
import { GRID_CENTER, addressLabel, allEdges } from "./simulation/grid";
import { URGENCIA_SPEED_THRESHOLD_KMH } from "./simulation/urgencia";
import { VehicleType } from "./simulation/types";

const VALID_VEHICLE_TYPES: VehicleType[] = ["ambulancia", "policia", "bomberos"];

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

const app = express();
app.use(cors());
app.use(compression());
app.use(express.json());

const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: "*" },
});

const historyStore = createHistoryStore();

const engine = new SimulationEngine(historyStore, (state) => {
  io.emit("simulationState", state);
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "rosario-semaforos-backend" });
});

app.get("/api/history", async (_req, res) => {
  const events = await engine.getHistory();
  res.json(events);
});

app.get("/api/grid", (_req, res) => {
  res.json({
    center: GRID_CENTER,
    urgenciaSpeedThresholdKmh: URGENCIA_SPEED_THRESHOLD_KMH,
    nodes: engine.getGrid().map((node) => ({ ...node, label: addressLabel(node) })),
    edges: allEdges(),
    hospitals: engine.getHospitals(),
  });
});

app.get("/api/addresses", (_req, res) => {
  res.json(engine.getAddresses());
});

io.on("connection", (socket) => {
  console.log(`[socket] cliente conectado: ${socket.id}`);

  socket.emit("trafficLightsSnapshot", engine.getAllTrafficLightsPublic());

  socket.on("forceUrgencia", (vehicleId: string) => {
    const ok = engine.forceUrgencia(vehicleId);
    socket.emit("forceUrgenciaResult", { vehicleId, ok });
  });

  socket.on("dispatchVehicle", (payload: { vehicleType: VehicleType; destinationNodeId: string }) => {
    if (!VALID_VEHICLE_TYPES.includes(payload?.vehicleType)) {
      socket.emit("dispatchVehicleResult", { ok: false, reason: "Tipo de vehiculo invalido" });
      return;
    }
    const result = engine.dispatchVehicle(payload.vehicleType, payload.destinationNodeId);
    socket.emit("dispatchVehicleResult", result);
  });

  socket.on("disconnect", () => {
    console.log(`[socket] cliente desconectado: ${socket.id}`);
  });
});

engine.start();

server.listen(PORT, () => {
  console.log(`Rosario Semaforos backend escuchando en http://localhost:${PORT}`);
});
