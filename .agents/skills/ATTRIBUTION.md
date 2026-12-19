# Atribuição e Catálogo de Agent Skills

As skills instaladas neste diretório (`.agents/skills/`) foram selecionadas e instaladas a partir do repositório curado **[Tech Leads Club — Agent Skills](https://github.com/tech-leads-club/agent-skills)**.

## Licença e Atribuição

- **Catálogo original**: [https://github.com/tech-leads-club/agent-skills](https://github.com/tech-leads-club/agent-skills)
- **Licença**: [Creative Commons Attribution 4.0 International (CC-BY-4.0)](https://creativecommons.org/licenses/by/4.0/) (salvo indicação específica no `SKILL.md` individual).
- **Atribuição**: Tech Leads Club e respectivos autores indicados nos metadados de cada `SKILL.md`.

## Skills Instaladas neste Repositório

| Skill | Categoria | Propósito neste Monólito Modular |
| :--- | :--- | :--- |
| `tlc-spec-driven` | Development | Planejamento e implementação orientada a specs em 4 fases (`Specify → Design → Tasks → Execute`) com fatias verticais, gates Python determinísticos e verificador independente |
| `tlc-spec-lean` | Development | Fluxo enxuto orientado a specs (`Plan → Build → Review`) para features ágeis mantendo critérios EARS e revisão por subagente independente |
| `coding-guidelines` | Development | Diretrizes comportamentais para reduzir erros comuns de LLMs (simplicidade, mudanças cirúrgicas, execução orientada a verificação) |
| `evolutionary-modular-architecture` | Architecture | Evolução de monólitos modulares, Bounded Contexts, Anti-Corruption Layer, outbox e resiliência |
| `modular-design-principles` | Architecture | 10 princípios de design modular (fronteiras, isolamento de estado, escala individual, contratos explícitos) e critério de split/merge |
| `tactical-ddd` | Architecture | Detecção de modelos anêmicos e modelagem tática DDD rica (`domain/`: Entities, Value Objects, Aggregates, Domain Events) |
| `coupling-analysis` | Architecture | Análise de acoplamento 3D (Força, Distância e Volatilidade) entre módulos antes de escalar ou extrair domínios |
| `create-adr` | Creation | Criação de Architecture Decision Records (MADR/Nygard) alinhados com `docs/adr/` |
| `the-judge` | Quality | Revisão de PR baseada em evidência (executa lint/typecheck/testes do repo antes de julgar) |
| `playwright-skill` | Web Automation | Automação de navegador e validação E2E com Playwright |

## Compatibilidade Multi-IA (Single Source of Truth)

Todas as skills residem fisicamente em `.agents/skills/` (padrão aberto Agent Skills) e são expostas via symlinks relativos para garantir compatibilidade automática sem duplicação:

- **Antigravity**: `.agents/skills/` e `.agent/skills/` + `AGENTS.md` / `GEMINI.md`
- **Claude Code**: `.claude/skills/` + `CLAUDE.md`
- **OpenAI Codex**: `.agents/skills/` e `.codex/skills/` + `AGENTS.md`
- **Gemini CLI**: `.gemini/skills/` + `GEMINI.md`
- **Cursor**: `.cursor/skills/` + `.cursor/rules/project-architecture.mdc` + `AGENTS.md`
- **GitHub Copilot**: `.github/skills/` + `.github/copilot-instructions.md`
- **Windsurf**: `.windsurf/skills/` + `AGENTS.md`
