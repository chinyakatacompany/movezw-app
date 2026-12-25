process.env.VITE_FLEET_DEMO_ONLY = "true";
process.env.VITE_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.VITE_SUPABASE_ANON_KEY = "local-demo-no-backend";
process.env.VITE_VAPID_PUBLIC_KEY = "";

const { createServer } = await import("vite");
const server = await createServer({
  server: { host: "127.0.0.1" },
});

await server.listen();
server.printUrls();

let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  await server.close();
  process.exit(0);
};

process.on("SIGINT", close);
process.on("SIGTERM", close);
