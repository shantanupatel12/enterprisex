import fs from 'node:fs';
import { pool, tx, schemaName } from './lib/core.js';

export async function migrate() {
  await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(44)');
    const schema = schemaName();
    await db.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    const { rows } = await db.query('SELECT to_regclass($1) AS t', [`${schema}.users`]);
    if (!rows[0].t) await db.query(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  });
}
if (process.argv[1]?.endsWith('migrate.ts')) { await migrate(); console.log('Schema ready'); await pool.end(); }
