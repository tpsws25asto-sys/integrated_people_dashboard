# Integrated People Dashboard – KPP Mining

Aplikasi web dengan login untuk:
- **Kesehatan karyawan**: sakit kritis & kronis, temuan MCU + tindak lanjut, pelaksanaan MCU
- **Roster operator forklift & merlo** (shift S1/S2, off, cuti, penanda induksi)
- **Pengajuan SIMPER** (status, rekap per unit)

Arsitektur: `public/` (front-end statis) → `app.js` (REST API Express) → **Neon Postgres** (lewat HTTP driver). Dihosting di **Wasmer Edge**, kode di **GitHub**.

```
├── server.js              # titik masuk (npm start)
├── app.js                 # API + login + statis
├── db.js                  # koneksi Neon
├── schema.sql             # tabel database
├── scripts/               # init-db.js, add-user.js, seed-lib.js
├── data/                  # seed.json (DATA ASLI, di-gitignore), seed.sample.json, demo-health.json (fiktif)
├── public/                # index.html, logo.png, vendor/chart.umd.js
├── test/api.test.js       # uji API (PGlite = Postgres in-memory)
└── .github/workflows/ci.yml
```

## 1. Siapkan Neon
1. Buat project di https://console.neon.tech → salin **connection string** (`...?sslmode=require`).
2. Salin `.env.example` → `.env`, isi `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`.
3. Buat tabel + isi data awal + admin pertama:
   ```bash
   npm install
   npm run db:init        # roster + SIMPER dari data/seed.json (jika ada)
   # npm run db:demo      # opsional: tambah data kesehatan DEMO (fiktif)
   ```
4. Tambah user lain: `npm run user:add -- budi passwordkuat123 viewer` (role `admin` = boleh ubah data, `viewer` = hanya lihat).

## 2. Jalankan lokal
```bash
npm run dev      # http://localhost:3000
npm test
```

## 3. GitHub
Gunakan repo **Private**. `data/seed.json` (nama + NRP asli) sudah di `.gitignore`; jangan di-commit.
```bash
git init && git add . && git commit -m "Integrated People Dashboard"
git branch -M main
git remote add origin https://github.com/USERNAME/integrated-people-dashboard.git
git push -u origin main
```

## 4. Wasmer Edge
Wasmer menjalankan Node.js (beta) dengan template Express: `npm start` dan port dari `PORT`.
```bash
wasmer login
wasmer deploy                    # dari folder project; ikuti prompt (aplikasi Node.js)
wasmer app secrets create DATABASE_URL "postgresql://...sslmode=require"
wasmer app secrets create SESSION_SECRET "<string acak 32+ karakter>"
wasmer app secrets create NODE_ENV "production"
wasmer deploy                    # deploy ulang agar secret terbaca
```
Secret juga bisa diisi lewat dashboard Wasmer (App → Settings → Secrets).
Cek halaman utama, login, lalu coba ubah satu data.

## Jika muncul "Error 500" di Wasmer
1. Buka `https://<app-anda>.wasmer.app/api/health`. Server sengaja tetap hidup saat konfigurasi salah dan menampilkan penyebabnya
   (mis. `Secret belum diisi: DATABASE_URL`, atau `db:false` + pesan koneksi Neon).
2. Lihat log: `wasmer app logs <nama-app>`.
3. Pastikan secret sudah dibuat **dan app di-deploy ulang**: `wasmer app secrets list`, lalu `wasmer deploy`.
4. Pastikan `DATABASE_URL` berakhiran `?sslmode=require` dan `npm run db:init` sudah dijalankan (tabel ada).

## Keamanan
- Data kesehatan + NRP = data pribadi: pakai HTTPS (otomatis di Wasmer), password kuat, role `viewer` untuk yang hanya melihat.
- Cookie login `HttpOnly`, `SameSite=Lax`, `Secure` saat `NODE_ENV=production`; login dibatasi 5 percobaan/10 menit.
- Setiap perubahan tercatat di tabel `audit_log`.
