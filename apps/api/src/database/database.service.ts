import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { getEnvConfig } from '../common/config/env';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor() {
    const env = getEnvConfig();
    const isLocalDb =
      env.databaseUrl.includes('localhost') ||
      env.databaseUrl.includes('127.0.0.1') ||
      env.databaseUrl.includes('@postgres:');
    this.pool = new Pool({
      connectionString: env.databaseUrl,
      ssl: isLocalDb ? undefined : { rejectUnauthorized: false },
      max: 20,
      idleTimeoutMillis: 30000,
    });
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(text, params);
  }

  async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
