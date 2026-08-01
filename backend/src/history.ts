import { initializeApp } from "firebase/app";
import { collection, getFirestore, addDoc, getDocs, query, orderBy, limit } from "firebase/firestore";
import { UrgenciaEvent } from "./simulation/types";
import { HistoryStore } from "./simulation/engine";
import { firebaseConfig } from "./firebaseConfig";

const MAX_EVENTS = 200;
const COLLECTION_NAME = "urgencias";

class MemoryHistoryStore implements HistoryStore {
  private events: UrgenciaEvent[] = [];

  addEvent(event: UrgenciaEvent): void {
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
  }

  listEvents(): UrgenciaEvent[] {
    return this.events;
  }
}

/**
 * Persiste el historial de urgencias en Firestore usando el SDK cliente de
 * Firebase (no requiere service account). Si Firestore falla (reglas de
 * seguridad, sin conexion, etc.) cae a un historial en memoria para que la
 * demo nunca se rompa por un problema de persistencia.
 */
class FirestoreHistoryStore implements HistoryStore {
  private fallback = new MemoryHistoryStore();
  private collectionRef;

  constructor() {
    const app = initializeApp(firebaseConfig);
    const db = getFirestore(app);
    this.collectionRef = collection(db, COLLECTION_NAME);
  }

  async addEvent(event: UrgenciaEvent): Promise<void> {
    this.fallback.addEvent(event);
    try {
      await addDoc(this.collectionRef, event);
    } catch (err) {
      console.warn("[historial] No se pudo escribir en Firestore, se guardo solo en memoria.", err);
    }
  }

  async listEvents(): Promise<UrgenciaEvent[]> {
    try {
      const q = query(this.collectionRef, orderBy("startedAt", "desc"), limit(MAX_EVENTS));
      const snapshot = await getDocs(q);
      if (snapshot.empty) return this.fallback.listEvents();
      return snapshot.docs.map((doc) => doc.data() as UrgenciaEvent);
    } catch (err) {
      console.warn("[historial] No se pudo leer Firestore, se devuelve el historial en memoria.", err);
      return this.fallback.listEvents();
    }
  }
}

export function createHistoryStore(): HistoryStore {
  try {
    console.log("[historial] Conectando a Firestore (proyecto: " + firebaseConfig.projectId + ")");
    return new FirestoreHistoryStore();
  } catch (err) {
    console.warn("[historial] Fallo al inicializar Firebase, usando historial en memoria.", err);
    return new MemoryHistoryStore();
  }
}
