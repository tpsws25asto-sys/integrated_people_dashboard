import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";

export const ENUM = {
  SIMPER: ["Belum ada keterangan", "Belum test", "Terjadwal test", "Lulus, belum terbit", "Lulus & terbit", "Tidak lulus"],
  MCU: ["Sudah", "Terjadwal", "Belum"],
  KES: ["Fit", "Fit dengan catatan", "Fit dengan pembatasan", "Tidak fit sementara", "-"],
  SEV: ["Ringan", "Sedang", "Berat"],
  TL: ["Belum", "Dalam Pemantauan", "Rujuk Spesialis", "Selesai"],
  KAT: ["Kronis", "Kritis"],
  KOND: ["Terkontrol", "Tidak terkontrol", "Rawat inap", "Dalam pemulihan"],
  CODE: ["S1", "S2", "E", "I"],
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);
const txt = (v, name, { max = 200, req = true } = {}) => {
  const s = String(v ?? "").trim();
  if (req && !s) throw bad(`${name} wajib diisi`);
  if (s.length > max) throw bad(`${name} terlalu panjang`);
  return s;
};
const oneOf = (v, list, name) => { if (!list.includes(v)) throw bad(`${name} tidak valid`); return v; };
const int = (v, min, max, name) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} tidak valid`); return n; };
const dateStr = (v, name, opt = false) => {
  if ((v === null || v === undefined || v === "") && opt) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw bad(`${name} harus berformat YYYY-MM-DD`);
  const d = new Date(v + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad(`${name} tidak valid`);
  return v;
};
const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const pad = (n) => String(n).padStart(2, "0");
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const empId = (v) => { const s = txt(v, "ID karyawan", { max: 40 }); if (!/^[A-Za-z0-9._-]+$/.test(s)) throw bad("ID hanya boleh huruf, angka, titik, minus, garis bawah"); return s.toUpperCase(); };

export function createApp(db, { secret, production = false, publicDir } = {}) {
  if (!secret || secret.length < 32) throw new Error("secret minimal 32 karakter");
  const app = express();
  const q = (t, p) => db.query(t, p || []);
  const root = publicDir || path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: "1mb" }));

  // ---------- sesi ----------
  const sign = (p) => {
    const body = Buffer.from(JSON.stringify(p)).toString("base64url");
    return body + "." + crypto.createHmac("sha256", secret).update(body).digest("base64url");
  };
  const verify = (t) => {
    if (!t || !t.includes(".")) return null;
    const [body, sig] = t.split(".");
    const exp = crypto.createHmac("sha256", secret).update(body).digest("base64url");
    const a = Buffer.from(sig), b = Buffer.from(exp);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try { const p = JSON.parse(Buffer.from(body, "base64url").toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
  };
  const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(";").map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.indexOf("="); return [s.slice(0, i), decodeURIComponent(s.slice(i + 1))]; }));
  app.use((req, res, next) => { const p = verify(cookies(req).ipd); req.user = p ? { username: p.u, role: p.r } : null; next(); });
  const needUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: "Belum login" }));
  const needAdmin = (req, res, next) => (req.user && req.user.role === "admin" ? next() : res.status(req.user ? 403 : 401).json({ error: req.user ? "Akses ditolak: hanya admin yang boleh mengubah data" : "Belum login" }));
  const audit = (req, action, detail) => q("INSERT INTO audit_log(username,action,detail) VALUES($1,$2,$3::jsonb)", [req.user?.username || null, action, JSON.stringify(detail || {})]).catch(() => {});

  const fails = new Map();
  const dummy = bcrypt.hashSync("dummy-password", 10);
  app.get("/api/health", wrap(async (req, res) => {
    try { await q("SELECT 1 AS ok"); res.json({ ok: true, db: true, node: process.version }); }
    catch (e) { res.status(503).json({ ok: false, db: false, error: String(e && e.message).slice(0, 200), node: process.version }); }
  }));
  app.post("/api/login", wrap(async (req, res) => {
    const username = txt(req.body.username, "Username", { max: 60 }).toLowerCase();
    const key = req.ip + "|" + username, f = fails.get(key);
    if (f && f.n >= 5 && Date.now() - f.t < 600000) throw new HttpError(429, "Terlalu banyak percobaan. Coba lagi 10 menit lagi.");
    const rows = await q("SELECT username,pw_hash,role FROM users WHERE username=$1", [username]);
    const ok = bcrypt.compareSync(String(req.body.password ?? ""), rows[0] ? rows[0].pw_hash : dummy) && rows[0];
    if (!ok) {
      fails.set(key, { n: (f && Date.now() - f.t < 600000 ? f.n : 0) + 1, t: Date.now() });
      throw new HttpError(401, "Username atau password salah");
    }
    fails.delete(key);
    res.cookie("ipd", sign({ u: rows[0].username, r: rows[0].role, exp: Date.now() + 7 * 864e5 }), { httpOnly: true, sameSite: "lax", secure: production, maxAge: 7 * 864e5, path: "/" });
    res.json({ user: { username: rows[0].username, role: rows[0].role } });
  }));
  app.post("/api/logout", (req, res) => { res.clearCookie("ipd", { path: "/" }); res.json({ ok: true }); });
  app.get("/api/me", needUser, (req, res) => res.json({ user: req.user }));

  // ---------- baca semua data ----------
  async function getRoster() {
    const [ops, months, days] = await Promise.all([
      q("SELECT name FROM r_operators ORDER BY id"),
      q("SELECT y,m FROM r_months ORDER BY y,m"),
      q("SELECT o.name AS name, r.d::text AS d, r.code AS code FROM r_days r JOIN r_operators o ON o.id=r.operator_id"),
    ]);
    const mm = months.map((x) => ({ y: +x.y, m: +x.m, rows: Object.fromEntries(ops.map((o) => [o.name, Array(dim(+x.y, +x.m)).fill("")])) }));
    const idx = new Map(mm.map((x) => [x.y * 12 + x.m, x]));
    for (const r of days) {
      const [Y, M, Dd] = r.d.split("-").map(Number);
      const mo = idx.get(Y * 12 + M - 1);
      if (mo && mo.rows[r.name]) mo.rows[r.name][Dd - 1] = r.code;
    }
    return { ops: ops.map((o) => o.name), months: mm };
  }
  const getSimper = async () => (await q("SELECT id,nama,nrp,jabatan AS jab,units AS unit,status,catatan AS cat,mirip FROM simper_requests ORDER BY id")).map((r) => ({ ...r, id: +r.id, unit: Array.isArray(r.unit) ? r.unit : [] }));
  async function getHealth() {
    const [emps, mcu, fnd, cas] = await Promise.all([
      q("SELECT id,nama,jabatan,umur,lokasi FROM h_employees ORDER BY id"),
      q("SELECT employee_id,status,tanggal::text AS d,penyedia,kesimpulan FROM h_mcu"),
      q("SELECT id,employee_id,temuan,kategori,tingkat,tanggal::text AS d,tindak_lanjut FROM h_findings ORDER BY id"),
      q("SELECT employee_id,kategori,diagnosis,kondisi,kontrol_terakhir::text AS ctrl,kontrol_berikutnya::text AS nxt,bulanan FROM h_cases"),
    ]);
    const M = new Map(mcu.map((r) => [r.employee_id, r])), C = new Map(cas.map((r) => [r.employee_id, r]));
    const F = new Map();
    fnd.forEach((r) => { if (!F.has(r.employee_id)) F.set(r.employee_id, []); F.get(r.employee_id).push({ id: +r.id, f: r.temuan, cat: r.kategori || "", sev: r.tingkat, d: r.d, tl: r.tindak_lanjut }); });
    return emps.map((e) => {
      const m = M.get(e.id), c = C.get(e.id);
      return {
        id: e.id, nama: e.nama, jab: e.jabatan, umur: e.umur, lok: e.lokasi || "",
        mcu: { st: m ? m.status : "Belum", d: m ? m.d : null, kl: m ? m.penyedia || "" : "" },
        kes: m && m.status === "Sudah" ? m.kesimpulan || "-" : "-",
        tem: F.get(e.id) || [],
        cs: c ? { kat: c.kategori, dx: c.diagnosis, kond: c.kondisi, ctrl: c.ctrl, next: c.nxt, m: Array.isArray(c.bulanan) ? c.bulanan : [] } : null,
      };
    });
  }
  app.get("/api/data", needUser, wrap(async (req, res) => {
    const [ros, sim, health] = await Promise.all([getRoster(), getSimper(), getHealth()]);
    res.json({ ros, sim, health });
  }));

  // ---------- roster ----------
  const rosCommon = (b) => ({ op: txt(b.op, "Operator", { max: 80 }), y: int(b.y, 2000, 2100, "Tahun"), m: int(b.m, 0, 11, "Bulan") });
  app.put("/api/roster/cell", needAdmin, wrap(async (req, res) => {
    const { op, y, m } = rosCommon(req.body), day = int(req.body.day, 1, dim(y, m), "Tanggal"), code = String(req.body.code ?? "");
    const d = `${y}-${pad(m + 1)}-${pad(day)}`;
    if (code === "") {
      await q("DELETE FROM r_days WHERE operator_id=(SELECT id FROM r_operators WHERE name=$1) AND d=$2::date", [op, d]);
    } else {
      oneOf(code, ENUM.CODE, "Kode");
      const r = await q("INSERT INTO r_days(operator_id,d,code) SELECT id,$2::date,$3::text FROM r_operators WHERE name=$1 AND EXISTS(SELECT 1 FROM r_months WHERE y=$4::int AND m=$5::int) ON CONFLICT (operator_id,d) DO UPDATE SET code=EXCLUDED.code RETURNING operator_id", [op, d, code, y, m]);
      if (!r.length) throw new HttpError(404, "Operator atau bulan tidak ditemukan");
    }
    res.json({ ok: true });
  }));
  app.post("/api/roster/fill", needAdmin, wrap(async (req, res) => {
    const { op, y, m } = rosCommon(req.body), n = dim(y, m), from = int(req.body.from, 1, n, "Dari tanggal"), to = int(req.body.to, from, n, "Sampai tanggal"), code = String(req.body.code ?? "");
    const a = `${y}-${pad(m + 1)}-${pad(from)}`, b = `${y}-${pad(m + 1)}-${pad(to)}`;
    if (code === "") {
      await q("DELETE FROM r_days WHERE operator_id=(SELECT id FROM r_operators WHERE name=$1) AND d BETWEEN $2::date AND $3::date", [op, a, b]);
    } else {
      oneOf(code, ENUM.CODE, "Kode");
      const r = await q("INSERT INTO r_days(operator_id,d,code) SELECT o.id,g::date,$2::text FROM r_operators o, generate_series($3::date,$4::date,interval '1 day') g WHERE o.name=$1 AND EXISTS(SELECT 1 FROM r_months WHERE y=$5::int AND m=$6::int) ON CONFLICT (operator_id,d) DO UPDATE SET code=EXCLUDED.code RETURNING operator_id", [op, code, a, b, y, m]);
      if (!r.length) throw new HttpError(404, "Operator atau bulan tidak ditemukan");
    }
    await audit(req, "roster.fill", { op, a, b, code });
    res.json({ ok: true });
  }));
  app.post("/api/roster/operators", needAdmin, wrap(async (req, res) => {
    const name = txt(req.body.name, "Nama operator", { max: 80 }).toUpperCase();
    const r = await q("INSERT INTO r_operators(name) VALUES($1) ON CONFLICT (name) DO NOTHING RETURNING id", [name]);
    if (!r.length) throw new HttpError(409, "Nama operator sudah ada");
    await audit(req, "roster.operator.add", { name });
    res.json({ ok: true });
  }));
  app.patch("/api/roster/operators", needAdmin, wrap(async (req, res) => {
    const name = txt(req.body.name, "Nama", { max: 80 }), newName = txt(req.body.newName, "Nama baru", { max: 80 }).toUpperCase();
    try {
      const r = await q("UPDATE r_operators SET name=$2 WHERE name=$1 RETURNING id", [name, newName]);
      if (!r.length) throw new HttpError(404, "Operator tidak ditemukan");
    } catch (e) { if (e.code === "23505") throw new HttpError(409, "Nama operator sudah ada"); throw e; }
    await audit(req, "roster.operator.rename", { name, newName });
    res.json({ ok: true });
  }));
  app.delete("/api/roster/operators", needAdmin, wrap(async (req, res) => {
    const name = txt(req.query.name, "Nama", { max: 80 });
    const r = await q("DELETE FROM r_operators WHERE name=$1 RETURNING id", [name]);
    if (!r.length) throw new HttpError(404, "Operator tidak ditemukan");
    await audit(req, "roster.operator.delete", { name });
    res.json({ ok: true });
  }));
  app.post("/api/roster/months", needAdmin, wrap(async (req, res) => {
    const y = int(req.body.y, 2000, 2100, "Tahun"), m = int(req.body.m, 0, 11, "Bulan");
    const r = await q("INSERT INTO r_months(y,m) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING y", [y, m]);
    if (!r.length) throw new HttpError(409, "Bulan tersebut sudah ada");
    await audit(req, "roster.month.add", { y, m });
    res.json({ ok: true });
  }));
  app.delete("/api/roster/months/:y/:m", needAdmin, wrap(async (req, res) => {
    const y = int(req.params.y, 2000, 2100, "Tahun"), m = int(req.params.m, 0, 11, "Bulan");
    const r = await q("WITH d AS (DELETE FROM r_days WHERE d >= make_date($1::int,$2::int+1,1) AND d < make_date($1::int,$2::int+1,1)+interval '1 month') DELETE FROM r_months WHERE y=$1::int AND m=$2::int RETURNING y", [y, m]);
    if (!r.length) throw new HttpError(404, "Bulan tidak ditemukan");
    await audit(req, "roster.month.delete", { y, m });
    res.json({ ok: true });
  }));

  // ---------- SIMPER ----------
  const simBody = (b) => ({
    nama: txt(b.nama, "Nama", { max: 120 }).toUpperCase(),
    nrp: txt(b.nrp, "NRP", { max: 40 }).toUpperCase(),
    jab: txt(b.jab, "Jabatan", { max: 80, req: false }).toUpperCase() || "MEKANIK",
    unit: (Array.isArray(b.unit) ? b.unit : []).map((u) => txt(u, "Unit", { max: 60, req: false })).filter(Boolean).slice(0, 30),
    status: oneOf(b.status ?? "Belum test", ENUM.SIMPER, "Status"),
    cat: txt(b.cat, "Catatan", { max: 500, req: false }),
    mirip: txt(b.mirip, "Nama mirip", { max: 300, req: false }),
  });
  app.post("/api/simper", needAdmin, wrap(async (req, res) => {
    const o = simBody(req.body);
    const r = await q("INSERT INTO simper_requests(nama,nrp,jabatan,units,status,catatan,mirip) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7) ON CONFLICT (nrp) DO NOTHING RETURNING id", [o.nama, o.nrp, o.jab, JSON.stringify(o.unit), o.status, o.cat, o.mirip]);
    if (!r.length) throw new HttpError(409, "NRP sudah ada di daftar");
    await audit(req, "simper.add", { nrp: o.nrp });
    res.json({ id: +r[0].id });
  }));
  app.put("/api/simper/:id", needAdmin, wrap(async (req, res) => {
    const id = int(req.params.id, 1, 2147483647, "ID"), o = simBody(req.body);
    try {
      const r = await q("UPDATE simper_requests SET nama=$2,nrp=$3,jabatan=$4,units=$5::jsonb,status=$6,catatan=$7,mirip=$8,updated_at=now() WHERE id=$1 RETURNING id", [id, o.nama, o.nrp, o.jab, JSON.stringify(o.unit), o.status, o.cat, o.mirip]);
      if (!r.length) throw new HttpError(404, "Data tidak ditemukan");
    } catch (e) { if (e.code === "23505") throw new HttpError(409, "NRP sudah dipakai data lain"); throw e; }
    await audit(req, "simper.update", { id, nrp: o.nrp, status: o.status });
    res.json({ ok: true });
  }));
  app.delete("/api/simper/:id", needAdmin, wrap(async (req, res) => {
    const id = int(req.params.id, 1, 2147483647, "ID");
    const r = await q("DELETE FROM simper_requests WHERE id=$1 RETURNING nrp", [id]);
    if (!r.length) throw new HttpError(404, "Data tidak ditemukan");
    await audit(req, "simper.delete", { id, nrp: r[0].nrp });
    res.json({ ok: true });
  }));
  app.post("/api/simper/import", needAdmin, wrap(async (req, res) => {
    if (!Array.isArray(req.body.rows) || !req.body.rows.length || req.body.rows.length > 500) throw bad("rows harus berisi 1-500 baris");
    const rows = req.body.rows.map((b) => { const o = simBody(b); return { nama: o.nama, nrp: o.nrp, jabatan: o.jab, units: o.unit, status: o.status, catatan: o.cat, mirip: o.mirip }; });
    const r = await q("INSERT INTO simper_requests(nama,nrp,jabatan,units,status,catatan,mirip) SELECT nama,nrp,jabatan,units,status,catatan,mirip FROM jsonb_to_recordset($1::jsonb) AS t(nama text,nrp text,jabatan text,units jsonb,status text,catatan text,mirip text) ON CONFLICT (nrp) DO NOTHING RETURNING id", [JSON.stringify(rows)]);
    await audit(req, "simper.import", { sent: rows.length, added: r.length });
    res.json({ added: r.length });
  }));

  // ---------- kesehatan ----------
  app.post("/api/health/employees", needAdmin, wrap(async (req, res) => {
    if (!Array.isArray(req.body.rows) || !req.body.rows.length || req.body.rows.length > 500) throw bad("rows harus berisi 1-500 baris");
    const rows = req.body.rows.map((b) => ({ id: empId(b.id), nama: txt(b.nama, "Nama", { max: 120 }), jabatan: txt(b.jab, "Jabatan", { max: 80 }), umur: b.umur === "" || b.umur == null ? null : int(b.umur, 15, 80, "Umur"), lokasi: txt(b.lok, "Lokasi", { max: 120, req: false }) }));
    await q("INSERT INTO h_employees(id,nama,jabatan,umur,lokasi) SELECT id,nama,jabatan,umur,lokasi FROM jsonb_to_recordset($1::jsonb) AS t(id text,nama text,jabatan text,umur int,lokasi text) ON CONFLICT (id) DO UPDATE SET nama=EXCLUDED.nama,jabatan=EXCLUDED.jabatan,umur=EXCLUDED.umur,lokasi=EXCLUDED.lokasi", [JSON.stringify(rows)]);
    await audit(req, "health.employee.upsert", { n: rows.length });
    res.json({ saved: rows.length });
  }));
  app.delete("/api/health/employees/:id", needAdmin, wrap(async (req, res) => {
    const id = empId(req.params.id);
    const r = await q("DELETE FROM h_employees WHERE id=$1 RETURNING id", [id]);
    if (!r.length) throw new HttpError(404, "Karyawan tidak ditemukan");
    await audit(req, "health.employee.delete", { id });
    res.json({ ok: true });
  }));
  const needEmp = async (id) => { if (!(await q("SELECT 1 AS x FROM h_employees WHERE id=$1", [id])).length) throw new HttpError(404, "ID karyawan tidak ditemukan"); };
  app.post("/api/health/op", needAdmin, wrap(async (req, res) => {
    const b = req.body, t = b.t;
    if (t === "mcu") {
      const id = empId(b.id), st = oneOf(b.st, ENUM.MCU, "Status MCU"), d = dateStr(b.d, "Tanggal", st === "Belum");
      const kes = st === "Sudah" ? oneOf(b.kes ?? "Fit", ENUM.KES, "Kesimpulan") : "-";
      await needEmp(id);
      await q("INSERT INTO h_mcu(employee_id,status,tanggal,penyedia,kesimpulan) VALUES($1,$2,$3::date,$4,$5) ON CONFLICT (employee_id) DO UPDATE SET status=EXCLUDED.status,tanggal=EXCLUDED.tanggal,penyedia=EXCLUDED.penyedia,kesimpulan=EXCLUDED.kesimpulan", [id, st, d, txt(b.kl, "Penyedia", { max: 120, req: false }), kes]);
    } else if (t === "tem") {
      const id = empId(b.id);
      await needEmp(id);
      await q("INSERT INTO h_findings(employee_id,temuan,kategori,tingkat,tanggal) VALUES($1,$2,$3,$4,$5::date)", [id, txt(b.f, "Temuan", { max: 160 }), txt(b.cat, "Kategori", { max: 80, req: false }), oneOf(b.sev, ENUM.SEV, "Tingkat"), dateStr(b.d, "Tanggal", true)]);
    } else if (t === "case") {
      const id = empId(b.id);
      await needEmp(id);
      await q("INSERT INTO h_cases(employee_id,kategori,diagnosis,kondisi,kontrol_terakhir,kontrol_berikutnya,bulanan) VALUES($1,$2,$3,$4,current_date,current_date+30,$5::jsonb) ON CONFLICT (employee_id) DO UPDATE SET kategori=EXCLUDED.kategori,diagnosis=EXCLUDED.diagnosis,kondisi=EXCLUDED.kondisi", [id, oneOf(b.kat, ENUM.KAT, "Kategori"), txt(b.dx, "Diagnosis", { max: 160 }), oneOf(b.kond, ENUM.KOND, "Kondisi"), JSON.stringify(Array.from({ length: 12 }, (_, i) => (i > new Date().getMonth() ? 3 : 0)))]);
    } else if (t === "tl") {
      const r = await q("UPDATE h_findings SET tindak_lanjut=$2 WHERE id=$1 RETURNING id", [int(b.fid, 1, 2147483647, "ID temuan"), oneOf(b.v, ENUM.TL, "Tindak lanjut")]);
      if (!r.length) throw new HttpError(404, "Temuan tidak ditemukan");
    } else if (t === "kond") {
      const r = await q("UPDATE h_cases SET kondisi=$2 WHERE employee_id=$1 RETURNING employee_id", [empId(b.id), oneOf(b.v, ENUM.KOND, "Kondisi")]);
      if (!r.length) throw new HttpError(404, "Kasus tidak ditemukan");
    } else throw bad("Jenis operasi tidak dikenal");
    await audit(req, "health." + t, { id: b.id || b.fid });
    res.json({ ok: true });
  }));

  // ---------- statis ----------
  app.use("/api", (req, res) => res.status(404).json({ error: "Endpoint tidak ditemukan" }));
  app.use(express.static(root, { index: "index.html" }));
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "JSON tidak valid" });
    console.error(err);
    res.status(500).json({ error: "Kesalahan server" });
  });
  return app;
}
