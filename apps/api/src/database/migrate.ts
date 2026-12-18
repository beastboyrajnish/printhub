import * as fs from 'fs';
import * as path from 'path';
import { Pool } from 'pg';
import { getEnvConfig } from '../common/config/env';

async function runMigrations(): Promise<void> {
  const env = getEnvConfig();
  const isLocalDb =
    env.databaseUrl.includes('localhost') ||
    env.databaseUrl.includes('127.0.0.1') ||
    env.databaseUrl.includes('@postgres:');
  const pool = new Pool({
    connectionString: env.databaseUrl,
    ssl: isLocalDb ? undefined : { rejectUnauthorized: false },
  });
  const migrationsDir = path.resolve(__dirname, '../../migrations');

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const existing = await pool.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [file],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        console.log(`Skipping already applied migration: ${file}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log(`Applying migration: ${file}`);
      await pool.query('BEGIN');
      try {
        await pool.query(sql);
        await pool.query(
          'INSERT INTO schema_migrations (filename) VALUES ($1)',
          [file],
        );
        await pool.query('COMMIT');
        console.log(`Applied migration: ${file}`);
      } catch (err) {
        await pool.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await pool.end();
  }
}

runMigrations()
  .then(() => {
    console.log('Migrations complete.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
