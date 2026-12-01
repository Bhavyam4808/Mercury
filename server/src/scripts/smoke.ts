import { io } from "socket.io-client";

const rawBase = process.env.BASE_URL ?? process.argv[2] ?? "";
const baseUrl = rawBase.replace(/\/+$/, "");

if (!baseUrl) {
  console.error("Usage: BASE_URL=https://your-server.onrender.com npm --workspace=server run smoke");
  process.exit(1);
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Smoke check failed: ${message}`);
  }
}

async function checkHealth(): Promise<void> {
  const res = await fetch(`${baseUrl}/api/v1/health`);
  assert(res.status === 200, `GET /api/v1/health expected 200, got ${res.status}`);
  const body = (await res.json()) as { success?: boolean; data?: { status?: string } };
  assert(body.success === true && body.data?.status === "ok", "Unexpected /api/v1/health payload");
  console.log("PASS: GET /api/v1/health -> 200 ok");
}

async function checkReady(): Promise<void> {
  const res = await fetch(`${baseUrl}/api/v1/ready`);
  assert(res.status === 200, `GET /api/v1/ready expected 200, got ${res.status}`);
  const body = (await res.json()) as { success?: boolean; data?: { status?: string } };
  assert(body.success === true && body.data?.status === "ready", "Unexpected /api/v1/ready payload");
  console.log("PASS: GET /api/v1/ready -> 200 ready");
}

async function checkProtectedRouteRequiresAuth(): Promise<void> {
  const res = await fetch(`${baseUrl}/api/v1/auth/me`);
  assert(res.status === 401, `GET /api/v1/auth/me without auth expected 401, got ${res.status}`);
  console.log("PASS: GET /api/v1/auth/me (unauthenticated) -> 401");
}

async function checkCorsRejectsDisallowedOrigin(): Promise<void> {
  const badOrigin = "https://disallowed-origin.example.invalid";
  const res = await fetch(`${baseUrl}/api/v1/health`, {
    method: "GET",
    headers: { Origin: badOrigin },
  });
  const allowedHeader = res.headers.get("access-control-allow-origin");
  assert(
    allowedHeader !== badOrigin && allowedHeader !== "*",
    `CORS unexpectedly allowed disallowed origin: ${allowedHeader}`
  );
  console.log("PASS: CORS rejects disallowed origin");
}

async function checkSocketRejectsUnauthenticated(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = io(baseUrl, {
      transports: ["websocket", "polling"],
      reconnection: false,
      timeout: 8000,
    });

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("Socket.IO unauthenticated handshake timed out"));
    }, 10_000);

    socket.on("connect", () => {
      clearTimeout(timer);
      socket.close();
      reject(new Error("Socket.IO unexpectedly accepted unauthenticated connection"));
    });

    socket.on("connect_error", () => {
      clearTimeout(timer);
      socket.close();
      resolve();
    });
  });
  console.log("PASS: Unauthenticated Socket.IO handshake rejected");
}

async function main(): Promise<void> {
  console.log(`Running post-deploy smoke checks against ${baseUrl}`);
  await checkHealth();
  await checkReady();
  await checkProtectedRouteRequiresAuth();
  await checkCorsRejectsDisallowedOrigin();
  await checkSocketRejectsUnauthenticated();
  console.log("All smoke checks passed.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
