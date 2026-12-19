import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DomainModuleName } from '../shared/types.ts';

export interface ModuleDatabaseOptions {
  /**
   * Diretório base para arquivos SQLite.
   * Use ':memory:' para bancos em memória (ideal para testes).
   */
  dataDir: string;
}

/**
 * Cria uma conexão SQLite isolada EXCLUSIVA para um único módulo de domínio.
 *
 * REGRA ARQUITETURAL:
 * Cada módulo possui seu próprio arquivo `<module>.db` (ou instância `:memory:` separada).
 * Nenhum módulo pode abrir ou consultar o banco de dados de outro módulo.
 */
export function createModuleDatabase(
  moduleName: DomainModuleName,
  options: ModuleDatabaseOptions,
): DatabaseSync {
  let dbPath: string;

  if (options.dataDir === ':memory:') {
    dbPath = ':memory:';
  } else {
    mkdirSync(options.dataDir, { recursive: true });
    dbPath = join(options.dataDir, `${moduleName}.db`);
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  return db;
}
