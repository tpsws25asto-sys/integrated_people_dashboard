-- Integrated People Dashboard - skema database (PostgreSQL / Neon)
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  username text UNIQUE NOT NULL,
  pw_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','viewer')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Modul kesehatan
CREATE TABLE IF NOT EXISTS h_employees (
  id text PRIMARY KEY,
  nama text NOT NULL,
  jabatan text NOT NULL,
  umur int,
  lokasi text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS h_mcu (
  employee_id text PRIMARY KEY REFERENCES h_employees(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('Sudah','Terjadwal','Belum')),
  tanggal date,
  penyedia text,
  kesimpulan text
);
CREATE TABLE IF NOT EXISTS h_findings (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES h_employees(id) ON DELETE CASCADE,
  temuan text NOT NULL,
  kategori text,
  tingkat text NOT NULL CHECK (tingkat IN ('Ringan','Sedang','Berat')),
  tanggal date,
  tindak_lanjut text NOT NULL DEFAULT 'Belum' CHECK (tindak_lanjut IN ('Belum','Dalam Pemantauan','Rujuk Spesialis','Selesai'))
);
CREATE INDEX IF NOT EXISTS h_findings_emp ON h_findings(employee_id);
CREATE TABLE IF NOT EXISTS h_cases (
  employee_id text PRIMARY KEY REFERENCES h_employees(id) ON DELETE CASCADE,
  kategori text NOT NULL CHECK (kategori IN ('Kronis','Kritis')),
  diagnosis text NOT NULL,
  kondisi text NOT NULL CHECK (kondisi IN ('Terkontrol','Tidak terkontrol','Rawat inap','Dalam pemulihan')),
  kontrol_terakhir date,
  kontrol_berikutnya date,
  bulanan jsonb NOT NULL DEFAULT '[0,0,0,0,0,0,0,0,0,0,0,0]'
);

-- Modul roster forklift & merlo (m = bulan 0-11)
CREATE TABLE IF NOT EXISTS r_operators (
  id serial PRIMARY KEY,
  name text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS r_months (
  y int NOT NULL,
  m int NOT NULL CHECK (m BETWEEN 0 AND 11),
  PRIMARY KEY (y, m)
);
CREATE TABLE IF NOT EXISTS r_days (
  operator_id int NOT NULL REFERENCES r_operators(id) ON DELETE CASCADE,
  d date NOT NULL,
  code text NOT NULL CHECK (code IN ('S1','S2','E','I')),
  PRIMARY KEY (operator_id, d)
);

-- Modul pengajuan SIMPER
CREATE TABLE IF NOT EXISTS simper_requests (
  id serial PRIMARY KEY,
  nama text NOT NULL,
  nrp text UNIQUE NOT NULL,
  jabatan text NOT NULL DEFAULT 'MEKANIK',
  units jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL,
  catatan text NOT NULL DEFAULT '',
  mirip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Jejak perubahan data
CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  username text,
  action text NOT NULL,
  detail jsonb
);
