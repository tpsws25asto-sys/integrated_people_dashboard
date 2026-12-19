// Mengisi data awal. q(text, params) -> Promise<rows>. Idempotent: hanya mengisi tabel yang masih kosong.
const count = async (q, t) => +(await q(`SELECT count(*)::int AS n FROM ${t}`))[0].n;

export async function seedAll(q, seed, { healthDemo = [] } = {}) {
  const done = {};
  if (seed.ros && !(await count(q, "r_operators"))) {
    for (const name of seed.ros.ops) await q("INSERT INTO r_operators(name) VALUES($1) ON CONFLICT DO NOTHING", [name]);
    const days = [];
    for (const mo of seed.ros.months) {
      await q("INSERT INTO r_months(y,m) VALUES($1,$2) ON CONFLICT DO NOTHING", [mo.y, mo.m]);
      for (const [op, codes] of Object.entries(mo.rows)) codes.forEach((c, i) => { if (c) days.push({ op, d: `${mo.y}-${String(mo.m + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`, code: c }); });
    }
    await q("INSERT INTO r_days(operator_id,d,code) SELECT o.id,t.d::date,t.code FROM jsonb_to_recordset($1::jsonb) AS t(op text,d text,code text) JOIN r_operators o ON o.name=t.op ON CONFLICT DO NOTHING", [JSON.stringify(days)]);
    done.roster = days.length;
  }
  if (seed.sim && !(await count(q, "simper_requests"))) {
    const rows = seed.sim.map((x) => ({ nama: x.nama, nrp: x.nrp, jabatan: x.jab, units: x.unit, status: x.status, catatan: x.cat || "", mirip: x.mirip || "" }));
    await q("INSERT INTO simper_requests(nama,nrp,jabatan,units,status,catatan,mirip) SELECT nama,nrp,jabatan,units,status,catatan,mirip FROM jsonb_to_recordset($1::jsonb) AS t(nama text,nrp text,jabatan text,units jsonb,status text,catatan text,mirip text) ON CONFLICT (nrp) DO NOTHING", [JSON.stringify(rows)]);
    done.simper = rows.length;
  }
  if (healthDemo.length && !(await count(q, "h_employees"))) {
    const J = JSON.stringify;
    await q("INSERT INTO h_employees(id,nama,jabatan,umur,lokasi) SELECT id,nama,jab,umur,lok FROM jsonb_to_recordset($1::jsonb) AS t(id text,nama text,jab text,umur int,lok text)", [J(healthDemo)]);
    await q("INSERT INTO h_mcu(employee_id,status,tanggal,penyedia,kesimpulan) SELECT id,m->>'st',(m->>'d')::date,m->>'kl',m->>'kes' FROM (SELECT t.id, t.mcu AS m FROM jsonb_to_recordset($1::jsonb) AS t(id text,mcu jsonb)) x", [J(healthDemo)]);
    const f = healthDemo.flatMap((e) => e.tem.map((t) => ({ id: e.id, ...t })));
    if (f.length) await q("INSERT INTO h_findings(employee_id,temuan,kategori,tingkat,tanggal,tindak_lanjut) SELECT id,f,cat,sev,d::date,tl FROM jsonb_to_recordset($1::jsonb) AS t(id text,f text,cat text,sev text,d text,tl text)", [J(f)]);
    const c = healthDemo.filter((e) => e.cs).map((e) => ({ id: e.id, ...e.cs }));
    if (c.length) await q("INSERT INTO h_cases(employee_id,kategori,diagnosis,kondisi,kontrol_terakhir,kontrol_berikutnya,bulanan) SELECT id,kat,dx,kond,ctrl::date,next::date,m FROM jsonb_to_recordset($1::jsonb) AS t(id text,kat text,dx text,kond text,ctrl text,next text,m jsonb)", [J(c)]);
    done.healthDemo = healthDemo.length;
  }
  return done;
}
