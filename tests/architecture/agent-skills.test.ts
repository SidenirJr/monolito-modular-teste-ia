import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

const ROOT_DIR = resolve(import.meta.dirname, '..', '..');
const CANONICAL_SKILLS_DIR = join(ROOT_DIR, '.agents', 'skills');

const EXPECTED_SKILLS = [
  'tlc-spec-driven',
  'tlc-spec-lean',
  'coding-guidelines',
  'evolutionary-modular-architecture',
  'modular-design-principles',
  'tactical-ddd',
  'coupling-analysis',
  'create-adr',
  'the-judge',
  'playwright-skill',
] as const;

const AGENT_SKILL_LINK_DIRS = [
  '.claude/skills',
  '.cursor/skills',
  '.codex/skills',
  '.gemini/skills',
  '.github/skills',
  '.windsurf/skills',
  '.agent/skills',
] as const;

const ROOT_INSTRUCTION_LINKS = [
  'CLAUDE.md',
  'GEMINI.md',
  '.github/copilot-instructions.md',
] as const;

describe('Compatibilidade Multi-IA e Integridade das Agent Skills', () => {
  it('todas as skills instaladas existem em .agents/skills com SKILL.md e frontmatter válido', () => {
    for (const skill of EXPECTED_SKILLS) {
      const skillFile = join(CANONICAL_SKILLS_DIR, skill, 'SKILL.md');
      assert.equal(existsSync(skillFile), true, `SKILL.md ausente para '${skill}'`);

      const content = readFileSync(skillFile, 'utf-8');
      assert.match(content, /^---\r?\n[\s\S]*?\r?\n---/, `Frontmatter YAML inválido em '${skill}'`);
      assert.match(content, /^name:\s*.+/m, `Campo 'name' ausente no frontmatter de '${skill}'`);
      assert.match(
        content,
        /^description:\s*.+/m,
        `Campo 'description' ausente no frontmatter de '${skill}'`,
      );
    }
  });

  it('todos os diretórios de skills por ferramenta de IA resolvem para a fonte única .agents/skills', () => {
    const canonicalResolved = realpathSync(CANONICAL_SKILLS_DIR);

    for (const relDir of AGENT_SKILL_LINK_DIRS) {
      const fullPath = join(ROOT_DIR, relDir);
      assert.equal(existsSync(fullPath), true, `Diretório/symlink ausente: ${relDir}`);
      assert.equal(
        realpathSync(fullPath),
        canonicalResolved,
        `${relDir} deve apontar para .agents/skills`,
      );
      assert.equal(
        existsSync(join(fullPath, 'tlc-spec-driven', 'SKILL.md')),
        true,
        `Skill tlc-spec-driven não acessível via ${relDir}`,
      );
    }
  });

  it('arquivos de instrução raiz (CLAUDE.md, GEMINI.md, copilot-instructions.md) apontam para AGENTS.md e regra do Cursor existe', () => {
    const canonicalAgents = realpathSync(join(ROOT_DIR, 'AGENTS.md'));

    for (const relFile of ROOT_INSTRUCTION_LINKS) {
      const fullPath = join(ROOT_DIR, relFile);
      assert.equal(existsSync(fullPath), true, `Arquivo/symlink de instrução ausente: ${relFile}`);
      assert.equal(
        realpathSync(fullPath),
        canonicalAgents,
        `${relFile} deve apontar para AGENTS.md`,
      );
    }

    const cursorRule = join(ROOT_DIR, '.cursor', 'rules', 'project-architecture.mdc');
    assert.equal(
      existsSync(cursorRule),
      true,
      'Regra .cursor/rules/project-architecture.mdc ausente',
    );
  });
});
