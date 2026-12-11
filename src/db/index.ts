import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

let lastDbHealth: { ok: boolean; checkedAt: number } = { ok: false, checkedAt: 0 };

export async function checkSqlHealth(): Promise<boolean> {
  const now = Date.now();
  if (now - lastDbHealth.checkedAt < 15_000) {
    return lastDbHealth.ok;
  }
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('SQL health timeout')), 1500)
      ),
    ]);
    lastDbHealth = { ok: true, checkedAt: now };
    return true;
  } catch {
    lastDbHealth = { ok: false, checkedAt: now };
    return false;
  }
}

export async function closePool(): Promise<void> {
  if (global._postgresPool) {
    const target = global._postgresPool;
    global._postgresPool = undefined;
    await target.end().catch(() => {});
  }
}
