// npm run user:add -- <username> <password> <admin|viewer>
import pg from "pg";
import bcrypt from "bcryptjs";

const [username, password, role = "viewer"] = process.argv.slice(2);
if (!process.env.DATABASE_URL || !username || !password || !["admin", "viewer"].includes(role) || password.length < 10) {
  console.error("Pemakaian: npm run user:add -- <username> <password minimal 10 karakter> <admin|viewer>  (DATABASE_URL harus terisi)");
  process.exit(1);
}
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
await c.query("INSERT INTO users(username,pw_hash,role) VALUES($1,$2,$3) ON CONFLICT (username) DO UPDATE SET pw_hash=EXCLUDED.pw_hash, role=EXCLUDED.role", [username.toLowerCase(), bcrypt.hashSync(password, 10), role]);
console.log(`User ${username.toLowerCase()} (${role}) disimpan.`);
await c.end();
