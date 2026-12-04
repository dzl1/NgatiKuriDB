// Applies migration/schema.sql to the database (idempotent: only adds what is missing).
// Usage: node migration/apply-schema.mjs   (needs network access to the SQL server; uses your az login)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';

const here = path.dirname(fileURLToPath(import.meta.url));
const pool = await sql.connect({
  server: process.env.SQL_SERVER || 'sql-ngatikuri-harbour.database.windows.net',
  database: process.env.SQL_DATABASE || 'harbour',
  options: { encrypt: true },
  authentication: { type: 'azure-active-directory-default', options: {} },
});
const statements = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8').split(/\n\s*\n/)
  .map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean);
for (const stmt of statements) await pool.request().batch(stmt);
const cols = await pool.request().query("SELECT name FROM sys.columns WHERE object_id = OBJECT_ID('dbo.Applicants') AND name IN ('DeletedAt','DeletedBy')"); const files = await pool.request().query("SELECT OBJECT_ID('dbo.Files') AS id");
console.log(`Schema applied (${statements.length} statements). Archive columns: ${cols.recordset.map((c) => c.name).join(', ') || 'MISSING'}. Files table: ${files.recordset[0].id ? 'present' : 'MISSING'}`);
await pool.close();
