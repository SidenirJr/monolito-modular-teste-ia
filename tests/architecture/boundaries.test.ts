import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { DOMAIN_MODULE_NAMES } from '../../src/shared/types.ts';

const ROOT_DIR = resolve(import.meta.dirname, '..', '..');
const SRC_DIR = join(ROOT_DIR, 'src');
const MODULES_DIR = join(SRC_DIR, 'modules');

function collectTsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractImportSpecifiers(fileContent: string): string[] {
  const specifiers: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null = regex.exec(fileContent);
  while (match !== null) {
    specifiers.push(match[1]);
    match = regex.exec(fileContent);
  }
  return specifiers;
}

function resolveImportPath(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) {
    return null;
  }
  return resolve(dirname(fromFile), specifier);
}

describe('Architecture Fitness Functions (Fronteiras do Monólito Modular)', () => {
  it('todo módulo de domínio deve conter os arquivos estruturais obrigatórios', () => {
    for (const moduleName of DOMAIN_MODULE_NAMES) {
      const moduleDir = join(MODULES_DIR, moduleName);
      const requiredFiles = [
        'MODULE.md',
        'index.ts',
        'public/contract.ts',
        'public/http-client.ts',
      ];
      for (const relFile of requiredFiles) {
        const fullPath = join(moduleDir, relFile);
        assert.equal(
          existsSync(fullPath),
          true,
          `Módulo '${moduleName}' está sem o arquivo obrigatório: ${relFile}`,
        );
      }
    }
  });

  it('módulos NUNCA podem importar internals (domain/application/infrastructure) de outros módulos', () => {
    const violations: string[] = [];

    for (const moduleName of DOMAIN_MODULE_NAMES) {
      const moduleDir = join(MODULES_DIR, moduleName);
      const files = collectTsFiles(moduleDir);

      for (const file of files) {
        const content = readFileSync(file, 'utf-8');
        const specifiers = extractImportSpecifiers(content);

        for (const specifier of specifiers) {
          const target = resolveImportPath(file, specifier);
          if (!target?.startsWith(MODULES_DIR)) {
            continue;
          }

          const relToModules = relative(MODULES_DIR, target).replaceAll('\\', '/');
          const [targetModule, targetSubdir] = relToModules.split('/');

          if (targetModule && targetModule !== moduleName && targetSubdir !== 'public') {
            violations.push(
              `${relative(ROOT_DIR, file)} importa arquivo interno proibido de '${targetModule}': ${specifier}`,
            );
          }
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Violações de fronteira entre módulos detectadas:\n${violations.join('\n')}`,
    );
  });

  it('camada domain/ de cada módulo deve ser pura (sem PostgreSQL/SQLite, HTTP ou dependência de application/infrastructure)', () => {
    const violations: string[] = [];
    const forbiddenModules = new Set(['pg', 'node:sqlite', 'node:http', 'node:https', 'node:net']);

    for (const moduleName of DOMAIN_MODULE_NAMES) {
      const domainDir = join(MODULES_DIR, moduleName, 'domain');
      const files = collectTsFiles(domainDir);

      for (const file of files) {
        const content = readFileSync(file, 'utf-8');
        const specifiers = extractImportSpecifiers(content);

        for (const specifier of specifiers) {
          if (forbiddenModules.has(specifier)) {
            violations.push(
              `${relative(ROOT_DIR, file)} importa módulo de infra proibido: ${specifier}`,
            );
            continue;
          }

          const target = resolveImportPath(file, specifier);
          if (!target) {
            continue;
          }

          const relToSrc = relative(SRC_DIR, target).replaceAll('\\', '/');
          if (
            relToSrc.includes('/infrastructure/') ||
            relToSrc.includes('/application/') ||
            relToSrc.startsWith('platform/') ||
            relToSrc.startsWith('bootstrap/')
          ) {
            violations.push(
              `${relative(ROOT_DIR, file)} viola pureza do domínio ao importar: ${relToSrc}`,
            );
          }
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Violações de pureza da camada domain/:\n${violations.join('\n')}`,
    );
  });

  it('shared/ e platform/ NUNCA devem importar módulos de domínio ou bootstrap', () => {
    const violations: string[] = [];

    for (const layer of ['shared', 'platform'] as const) {
      const files = collectTsFiles(join(SRC_DIR, layer));
      for (const file of files) {
        const content = readFileSync(file, 'utf-8');
        const specifiers = extractImportSpecifiers(content);

        for (const specifier of specifiers) {
          const target = resolveImportPath(file, specifier);
          if (!target) {
            continue;
          }
          const relToSrc = relative(SRC_DIR, target).replaceAll('\\', '/');
          if (relToSrc.startsWith('modules/') || relToSrc.startsWith('bootstrap/')) {
            violations.push(`${relative(ROOT_DIR, file)} não pode importar ${relToSrc}`);
          }
          if (layer === 'shared' && relToSrc.startsWith('platform/')) {
            violations.push(`${relative(ROOT_DIR, file)} (shared) não pode importar ${relToSrc}`);
          }
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Violações de direção de dependência em shared/platform:\n${violations.join('\n')}`,
    );
  });

  it('nenhum módulo deve abrir diretamente o banco de dados de outro módulo', () => {
    const violations: string[] = [];

    for (const moduleName of DOMAIN_MODULE_NAMES) {
      const files = collectTsFiles(join(MODULES_DIR, moduleName));
      for (const file of files) {
        const content = readFileSync(file, 'utf-8');
        const regex = /createModuleDatabase\(\s*['"]([^'"]+)['"]/g;
        let match: RegExpExecArray | null = regex.exec(content);
        while (match !== null) {
          if (match[1] !== moduleName) {
            violations.push(
              `${relative(ROOT_DIR, file)} tentou abrir banco do módulo '${match[1]}'`,
            );
          }
          match = regex.exec(content);
        }
      }
    }

    assert.deepEqual(violations, [], `Violações de isolamento de banco:\n${violations.join('\n')}`);
  });
});
