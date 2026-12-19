import express from "express";

const port = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === "production";

async function buildApp() {
  const missing = ["DATABASE_URL", "SESSION_SECRET"].filter((k) => !process.env[k]);
  if (missing.length) throw new Error("Secret belum diisi: " + missing.join(", "));
  if (process.env.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET minimal 32 karakter");
  const { createApp } = await import("./app.js");
  const { createDb } = await import("./db.js");
  return createApp(createDb(process.env.DATABASE_URL), { secret: process.env.SESSION_SECRET, production });
}

// Bila konfigurasi/modul bermasalah, server tetap hidup dan menampilkan penyebabnya
// (buka /api/health) alih-alih "Error 500" tanpa keterangan.
function diagnosticApp(err) {
  console.error("GAGAL START:", err);
  const info = () => ({
    ok: false,
    error: String(err && err.message || err).slice(0, 300),
    node: process.version,
    env: { DATABASE_URL: !!process.env.DATABASE_URL, SESSION_SECRET: !!process.env.SESSION_SECRET, NODE_ENV: process.env.NODE_ENV || null, PORT: process.env.PORT || null },
  });
  const app = express();
  app.get("/api/health", (req, res) => res.status(503).json(info()));
  app.use((req, res) => res.status(503).type("text").send("Aplikasi belum siap: " + info().error + "\nDetail: /api/health"));
  return app;
}

process.on("unhandledRejection", (e) => console.error("unhandledRejection:", e));
process.on("uncaughtException", (e) => console.error("uncaughtException:", e));

let app;
try { app = await buildApp(); } catch (e) { app = diagnosticApp(e); }
app.listen(port, "0.0.0.0", () => console.log(`Integrated People Dashboard berjalan di port ${port}`));
