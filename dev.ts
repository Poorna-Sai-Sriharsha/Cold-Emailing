// `bun run dev` starts the Hono API (3001) and Vite (5173) together.
// Uses the running Bun binary rather than relying on `bun`/`bunx` being on PATH.
export {};

const bun = process.execPath;

const api = Bun.spawn([bun, "--hot", "server/index.ts"], {
  stdout: "inherit",
  stderr: "inherit",
  env: { ...process.env, NODE_ENV: "development" },
});

const web = Bun.spawn([bun, "run", "vite"], {
  stdout: "inherit",
  stderr: "inherit",
});

const shutdown = () => {
  try {
    api.kill();
  } catch {}
  try {
    web.kill();
  } catch {}
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await Promise.all([api.exited, web.exited]);
shutdown();
