const isLocalDev =
  typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

// En dev (ng serve) el backend corre aparte en :3000. En produccion
// (Firebase Hosting) el mismo dominio resuelve /api y /socket.io hacia la
// Cloud Function via rewrites, asi que no hace falta una URL absoluta.
export const environment = {
  production: !isLocalDev,
  apiUrl: isLocalDev ? "http://localhost:3000" : "",
  socketUrl: isLocalDev ? "http://localhost:3000" : "",
};
