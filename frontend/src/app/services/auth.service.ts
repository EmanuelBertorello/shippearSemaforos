import { Injectable, signal } from "@angular/core";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  browserLocalPersistence,
  setPersistence,
  User,
} from "firebase/auth";
import { firebaseConfig } from "../firebase.config";

@Injectable({ providedIn: "root" })
export class AuthService {
  private app = initializeApp(firebaseConfig);
  private auth = getAuth(this.app);

  /** null = todavia no se resolvio el estado inicial de sesion. */
  readonly user = signal<User | null | undefined>(undefined);
  readonly error = signal<string | null>(null);
  readonly loading = signal(false);

  constructor() {
    setPersistence(this.auth, browserLocalPersistence).catch(() => undefined);
    onAuthStateChanged(this.auth, (user) => this.user.set(user));
  }

  async login(email: string, password: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      await signInWithEmailAndPassword(this.auth, email, password);
    } catch (err) {
      this.error.set(mapAuthError(err));
    } finally {
      this.loading.set(false);
    }
  }

  logout(): Promise<void> {
    return signOut(this.auth);
  }
}

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "Email o contraseña incorrectos.";
  }
  if (code.includes("too-many-requests")) {
    return "Demasiados intentos. Probá de nuevo en un rato.";
  }
  return "No se pudo iniciar sesión.";
}
