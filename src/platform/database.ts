import { AsyncLocalStorage } from 'node:async_hooks';
import pg, {
  type Pool as PgPool,
  type PoolClient,
  type QueryResult,
  type QueryResultRow,
} from 'pg';
import type { DomainModuleName } from '../shared/types.ts';

const { Pool } = pg;

const VALID_SCHEMA_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export interface ModuleDatabaseOptions {
  /**
   * Connection string PostgreSQL exclusiva deste módulo de domínio.
   */
  connectionString: string;
  /**
   * Schema PostgreSQL utilizado pela conexão (padrão: 'public').
   * Útil para isolar bancos em testes automatizados mantendo o PostgreSQL real.
   */
  schema?: string;
  /**
   * Quando true e schema !== 'public', remove o schema ao encerrar a conexão.
   */
  dropSchemaOnClose?: boolean;
  /**
   * Máximo de conexões no pool deste módulo (padrão: 10).
   */
  maxConnections?: number;
}

/**
 * Pool PostgreSQL isolado e exclusivo para um único módulo de domínio,
 * com suporte transparente a transações assíncronas via AsyncLocalStorage.
 *
 * REGRA ARQUITETURAL:
 * Cada módulo conecta-se exclusivamente ao seu próprio banco PostgreSQL
 * (`inventory_db`, `finance_db`, `orders_db`) com credenciais dedicadas.
 */
export class ModuleDatabase {
  readonly moduleName: DomainModuleName;
  readonly schema: string;
  private readonly connectionString: string;
  private readonly dropSchemaOnClose: boolean;
  private readonly maxConnections: number;
  private readonly txStorage = new AsyncLocalStorage<PoolClient>();
  private pool: PgPool | null = null;

  constructor(moduleName: DomainModuleName, options: ModuleDatabaseOptions) {
    const schema = options.schema?.trim() || 'public';
    if (!VALID_SCHEMA_NAME.test(schema)) {
      throw new Error(`Nome de schema PostgreSQL inválido para '${moduleName}': '${schema}'.`);
    }

    this.moduleName = moduleName;
    this.connectionString = options.connectionString;
    this.schema = schema;
    this.dropSchemaOnClose = options.dropSchemaOnClose ?? false;
    this.maxConnections = options.maxConnections ?? 10;
  }

  async initialize(): Promise<void> {
    if (this.pool) {
      return;
    }

    if (this.schema !== 'public') {
      const bootstrapPool = new Pool({
        connectionString: this.connectionString,
        max: 1,
      });
      try {
        await bootstrapPool.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
      } finally {
        await bootstrapPool.end();
      }
    }

    const pool = new Pool({
      connectionString: this.connectionString,
      max: this.maxConnections,
      options: this.schema !== 'public' ? `-c search_path="${this.schema}"` : undefined,
    });

    try {
      await pool.query('SELECT 1');
    } catch (error) {
      await pool.end();
      throw error;
    }

    this.pool = pool;
  }

  isInTransaction(): boolean {
    return this.txStorage.getStore() !== undefined;
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: ReadonlyArray<unknown>,
  ): Promise<QueryResult<T>> {
    const txClient = this.txStorage.getStore();
    const values = params ? [...params] : undefined;
    if (txClient) {
      return txClient.query<T>(text, values);
    }
    return this.getPool().query<T>(text, values);
  }

  async exec(sql: string): Promise<void> {
    await this.query(sql);
  }

  async runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txStorage.getStore()) {
      return fn();
    }

    const client = await this.getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await this.txStorage.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    const activePool = this.pool;
    if (!activePool) {
      return;
    }
    this.pool = null;

    try {
      if (this.dropSchemaOnClose && this.schema !== 'public') {
        await activePool.query(`DROP SCHEMA IF EXISTS "${this.schema}" CASCADE`);
      }
    } finally {
      await activePool.end();
    }
  }

  private getPool(): PgPool {
    if (!this.pool) {
      throw new Error(
        `Banco do módulo '${this.moduleName}' ainda não foi inicializado. Execute initialize() antes de consultar.`,
      );
    }
    return this.pool;
  }
}

/**
 * Cria uma conexão PostgreSQL isolada EXCLUSIVA para um único módulo de domínio.
 *
 * REGRA ARQUITETURAL:
 * Cada módulo possui seu próprio banco (`inventory_db`, `finance_db`, `orders_db`).
 * Nenhum módulo pode abrir ou consultar o banco de dados de outro módulo.
 */
export function createModuleDatabase(
  moduleName: DomainModuleName,
  options: ModuleDatabaseOptions,
): ModuleDatabase {
  return new ModuleDatabase(moduleName, options);
}
