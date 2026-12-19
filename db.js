// Koneksi ke Neon lewat HTTP (fetch) - cocok untuk runtime edge/sandbox seperti Wasmer Edge.
import { neon } from "@neondatabase/serverless";

export function createDb(connectionString) {
  const sql = neon(connectionString);
  return { query: (text, params = []) => sql.query(text, params) };
}
