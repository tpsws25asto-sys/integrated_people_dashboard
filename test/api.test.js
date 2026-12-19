import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import bcrypt from "bcryptjs";
import { PGlite } from "@electric-sql/pglite";
import { createApp } from "../app.js";
import { seedAll } from "../scripts/seed-lib.js";

const rd = (f) => JSON.parse(fs.readFileSync(new URL("../data/" + f, import.meta.url), "utf8"));
let server, base, pg;
const jar = {};
async function call(method, url, body, who = "admin") {
  const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get("set-cookie");
  if (sc) jar[who] = sc.split(";")[0];
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
}

test.before(async () => {
  pg = new PGlite();
  await pg.exec(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const q = async (t, p) => (await pg.query(t, p)).rows;
  await seedAll(q, rd("seed.sample.json"), { healthDemo: rd("demo-health.json") });
  await q("INSERT INTO users(username,pw_hash,role) VALUES('admin',$1,'admin'),('tamu',$2,'viewer')", [bcrypt.hashSync("rahasia-admin-1", 4), bcrypt.hashSync("rahasia-tamu-1", 4)]);
  const app = createApp({ query: q }, { secret: "x".repeat(40) });
  server = http.createServer(app).listen(0);
  base = "http://127.0.0.1:" + server.address().port;
});
test.after(async () => { server.close(); await pg.close(); });

test("health check tanpa login", async () => {
  const r = await call("GET", "/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.db, true);
});

test("login: wajib, salah ditolak, benar berhasil", async () => {
  assert.equal((await call("GET", "/api/data")).status, 401);
  assert.equal((await call("POST", "/api/login", { username: "admin", password: "salah" })).status, 401);
  assert.equal((await call("POST", "/api/login", { username: "admin", password: "rahasia-admin-1" })).status, 200);
  assert.equal((await call("POST", "/api/login", { username: "tamu", password: "rahasia-tamu-1" }, "tamu")).body.user.role, "viewer");
});

test("GET /api/data memuat roster, SIMPER, kesehatan", async () => {
  const { body } = await call("GET", "/api/data");
  assert.deepEqual(body.ros.ops, ["OPERATOR A", "OPERATOR B"]);
  assert.equal(body.ros.months[0].rows["OPERATOR A"].length, 31);
  assert.equal(body.ros.months[0].rows["OPERATOR A"][10], "I");
  assert.equal(body.sim.length, 2);
  assert.deepEqual(body.sim[0].unit, ["G460", "WT"]);
  assert.equal(body.health.length, 140);
  assert.ok(body.health.some((e) => e.cs) && body.health.some((e) => e.tem.length));
});

test("viewer tidak boleh mengubah data", async () => {
  assert.equal((await call("POST", "/api/simper", { nama: "x", nrp: "x1" }, "tamu")).status, 403);
  assert.equal((await call("PUT", "/api/roster/cell", { op: "OPERATOR A", y: 2026, m: 11, day: 1, code: "E" }, "tamu")).status, 403);
  assert.equal((await call("GET", "/api/data", null, "tamu")).status, 200);
});

test("roster: sel, isi rentang, operator, bulan", async () => {
  assert.equal((await call("PUT", "/api/roster/cell", { op: "OPERATOR A", y: 2026, m: 11, day: 1, code: "E" })).status, 200);
  assert.equal((await call("POST", "/api/roster/fill", { op: "OPERATOR B", y: 2026, m: 11, from: 1, to: 5, code: "I" })).status, 200);
  let r = (await call("GET", "/api/data")).body.ros.months[0].rows;
  assert.equal(r["OPERATOR A"][0], "E");
  assert.deepEqual(r["OPERATOR B"].slice(0, 6), ["I", "I", "I", "I", "I", "S2"]);
  await call("PUT", "/api/roster/cell", { op: "OPERATOR A", y: 2026, m: 11, day: 1, code: "" });
  assert.equal((await call("GET", "/api/data")).body.ros.months[0].rows["OPERATOR A"][0], "");
  assert.equal((await call("PUT", "/api/roster/cell", { op: "OPERATOR A", y: 2026, m: 11, day: 32, code: "S1" })).status, 400);
  assert.equal((await call("PUT", "/api/roster/cell", { op: "OPERATOR A", y: 2026, m: 11, day: 1, code: "XX" })).status, 400);
  assert.equal((await call("POST", "/api/roster/operators", { name: "operator c" })).status, 200);
  assert.equal((await call("POST", "/api/roster/operators", { name: "OPERATOR C" })).status, 409);
  assert.equal((await call("PATCH", "/api/roster/operators", { name: "OPERATOR C", newName: "OPERATOR D" })).status, 200);
  assert.equal((await call("POST", "/api/roster/months", { y: 2027, m: 1 })).status, 200);
  assert.equal((await call("POST", "/api/roster/months", { y: 2027, m: 1 })).status, 409);
  await call("POST", "/api/roster/fill", { op: "OPERATOR D", y: 2027, m: 1, from: 1, to: 28, code: "S1" });
  r = (await call("GET", "/api/data")).body.ros;
  const feb = r.months.find((x) => x.y === 2027);
  assert.equal(feb.rows["OPERATOR D"].filter((c) => c === "S1").length, 28);
  assert.equal((await call("DELETE", "/api/roster/months/2027/1")).status, 200);
  assert.equal((await call("DELETE", "/api/roster/operators?name=OPERATOR%20D")).status, 200);
  assert.equal((await call("GET", "/api/data")).body.ros.ops.length, 2);
});

test("SIMPER: tambah, duplikat NRP, ubah, impor, hapus", async () => {
  const add = await call("POST", "/api/simper", { nama: "baru satu", nrp: "kpp-kt99999", jab: "mekanik", unit: ["G460", " WT "], status: "Belum test", cat: "", mirip: "" });
  assert.equal(add.status, 200);
  assert.equal((await call("POST", "/api/simper", { nama: "dup", nrp: "KPP-KT99999", status: "Belum test" })).status, 409);
  assert.equal((await call("POST", "/api/simper", { nama: "x", nrp: "k1", status: "ngawur" })).status, 400);
  assert.equal((await call("PUT", "/api/simper/" + add.body.id, { nama: "BARU SATU", nrp: "KPP-KT99999", jab: "MEKANIK", unit: ["G460"], status: "Terjadwal test" })).status, 200);
  let s = (await call("GET", "/api/data")).body.sim.find((x) => x.id === add.body.id);
  assert.equal(s.status, "Terjadwal test");
  assert.deepEqual(s.unit, ["G460"]);
  const imp = await call("POST", "/api/simper/import", { rows: [{ nama: "i1", nrp: "KPP-I1", status: "Belum test", unit: ["FT"] }, { nama: "dup", nrp: "KPP-KT99999", status: "Belum test" }] });
  assert.equal(imp.body.added, 1);
  assert.equal((await call("DELETE", "/api/simper/" + add.body.id)).status, 200);
  assert.equal((await call("DELETE", "/api/simper/" + add.body.id)).status, 404);
});

test("kesehatan: karyawan, MCU, temuan, kasus, tindak lanjut", async () => {
  assert.equal((await call("POST", "/api/health/employees", { rows: [{ id: "t-001", nama: "Uji Coba", jab: "Welder", umur: 33, lok: "Bays" }] })).status, 200);
  assert.equal((await call("POST", "/api/health/op", { t: "mcu", id: "T-001", st: "Sudah", d: "2026-12-01", kl: "Klinik Prima Sehat", kes: "Fit dengan catatan" })).status, 200);
  assert.equal((await call("POST", "/api/health/op", { t: "tem", id: "T-001", f: "Gula darah tinggi", cat: "Metabolik", sev: "Sedang", d: "2026-12-01" })).status, 200);
  assert.equal((await call("POST", "/api/health/op", { t: "case", id: "T-001", kat: "Kronis", dx: "Diabetes Mellitus", kond: "Terkontrol" })).status, 200);
  let e = (await call("GET", "/api/data")).body.health.find((x) => x.id === "T-001");
  assert.equal(e.mcu.st, "Sudah"); assert.equal(e.kes, "Fit dengan catatan");
  assert.equal(e.tem[0].tl, "Belum"); assert.equal(e.cs.dx, "Diabetes Mellitus"); assert.equal(e.cs.m.length, 12);
  assert.equal((await call("POST", "/api/health/op", { t: "tl", fid: e.tem[0].id, v: "Rujuk Spesialis" })).status, 200);
  assert.equal((await call("POST", "/api/health/op", { t: "kond", id: "T-001", v: "Rawat inap" })).status, 200);
  e = (await call("GET", "/api/data")).body.health.find((x) => x.id === "T-001");
  assert.equal(e.tem[0].tl, "Rujuk Spesialis"); assert.equal(e.cs.kond, "Rawat inap");
  assert.equal((await call("POST", "/api/health/op", { t: "mcu", id: "TIDAK-ADA", st: "Belum" })).status, 404);
  assert.equal((await call("POST", "/api/health/op", { t: "tem", id: "T-001", f: "x", sev: "Parah" })).status, 400);
  assert.equal((await call("DELETE", "/api/health/employees/T-001")).status, 200);
});

test("audit log tercatat & logout", async () => {
  const n = (await pg.query("SELECT count(*)::int AS n FROM audit_log")).rows[0].n;
  assert.ok(n > 5);
  await call("POST", "/api/logout", {}, "tamu");
});
