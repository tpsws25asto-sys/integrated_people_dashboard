// Membuat tabel + mengisi data awal + membuat user admin pertama.
//   npm run db:init          -> skema + roster + SIMPER (data/seed.json, atau seed.sample.json bila tidak ada)
//   npm run db:demo          -> sama, ditambah data kesehatan DEMO (fiktif)
import fs from "node:fs";
import pg from "pg";
import bcrypt from "bcryptjs";
import { seedAll } from "./seed-lib.js";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL belum diisi (lihat .env.example)"); process.exit(1); }
const rd = (f) => JSON.parse(fs.readFileSync(new URL("../data/" + f, import.meta.url), "utf8"));
const has = (f) => fs.existsSync(new URL("../data/" + f, import.meta.url));

const client = new pg.Client({ connectionString: url });
await client.connect();
const q = async (t, p) => (await client.query(t, p)).rows;
try {
  await client.query(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  console.log("Skema siap.");
  const file = has("seed.json") ? "seed.json" : "seed.sample.json";
  const done = await seedAll(q, rd(file), { healthDemo: process.argv.includes("--demo") ? rd("demo-health.json") : [] });
  console.log("Seed dari", file, "->", Object.keys(done).length ? done : "tidak ada yang diisi (tabel sudah berisi)");
  const { ADMIN_USERNAME: u, ADMIN_PASSWORD: p } = process.env;
  if (u && p) {
    if (p.length < 10) throw new Error("ADMIN_PASSWORD minimal 10 karakter");
    await q("INSERT INTO users(username,pw_hash,role) VALUES($1,$2,'admin') ON CONFLICT (username) DO NOTHING", [u.toLowerCase(), bcrypt.hashSync(p, 10)]);
    console.log("User admin:", u.toLowerCase());
  } else console.log("ADMIN_USERNAME / ADMIN_PASSWORD tidak diisi -> user tidak dibuat. Gunakan: npm run user:add -- <username> <password> <admin|viewer>");
} finally { await client.end(); }
