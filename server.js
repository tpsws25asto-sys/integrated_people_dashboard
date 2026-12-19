import { createApp } from "./app.js";
import { createDb } from "./db.js";

const url = process.env.DATABASE_URL;
const secret = process.env.SESSION_SECRET;
if (!url || !secret || secret.length < 32) {
  console.error("DATABASE_URL dan SESSION_SECRET (minimal 32 karakter) wajib diisi. Lihat .env.example");
  process.exit(1);
}
const app = createApp(createDb(url), { secret, production: process.env.NODE_ENV === "production" });
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Integrated People Dashboard berjalan di port ${port}`));
