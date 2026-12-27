# AGENTS.md — Guia Operacional para Agentes de IA

Este documento define as **regras arquiteturais inegociáveis**, a estrutura do código e os fluxos de trabalho para qualquer agente de IA (ou desenvolvedor humano) que trabalhe neste repositório.

> **Leia este arquivo inteiro antes de modificar qualquer código.**
> Se sua tarefa estiver restrita a um único domínio, leia também apenas o `MODULE.md` daquele módulo (`src/modules/<modulo>/MODULE.md`) para economizar contexto e evitar acoplamento acidental.

---

## 1. Visão Geral do Projeto

Este repositório é uma implementação de referência de um **Monólito Modular com Escalabilidade Independente por Domínio** em TypeScript (executado nativamente no Node.js 24, **zero dependências de runtime**, com kit de qualidade em `devDependencies`: Biome, TypeScript e Playwright).

Domínios implementados (Mini-ERP Comercial):

- **`inventory`** (`src/modules/inventory/`): Catálogo de SKUs, saldo disponível/reservado, reservas atômicas e histórico de movimentações.
- **`finance`** (`src/modules/finance/`): Contas de clientes, saldo e limite de crédito, cobrança de pedidos, estornos e livro-razão (ledger).
- **`orders`** (`src/modules/orders/`): Orquestrador do ciclo de vida de pedidos (Saga de Checkout com compensação automática em caso de recusa financeira).

**Propriedade Central — Transparência de Localização & Escala Independente:**
A **mesma base de código** pode rodar:

1. **Como Monólito Unificado** (`ENABLED_MODULES=all`): todos os módulos no mesmo processo, comunicando-se _In-Process_ (chamada direta em memória).
2. **Escalado por Domínio** (`ENABLED_MODULES=inventory`, `ENABLED_MODULES=finance`, `ENABLED_MODULES=orders`, `ENABLED_MODULES=gateway`): cada domínio em processo/container separado, comunicando-se via HTTP RPC interno (`/_internal/<modulo>/<operacao>`) e eventos remotos (`/_internal/events`).
3. **Em Modo Híbrido** (ex.: `ENABLED_MODULES=inventory,orders` + `FINANCE_SERVICE_URL=...`): apenas o domínio gargalo é extraído/escalado enquanto os demais seguem _In-Process_.

---

## 2. Regras Arquiteturais Inegociáveis (Invariantes)

Qualquer PR ou edição que violar estas regras **falhará nos testes arquiteturais** (`npm run test:arch`):

### Regra 1 — Fronteira Estrita entre Módulos (`public/` somente)

- Um módulo `A` **NUNCA** pode importar arquivos de `domain/`, `application/`, `infrastructure/` ou `index.ts` de um módulo `B`.
- A **ÚNICA** pasta de outro módulo que pode ser importada é `src/modules/<outro>/public/` (interfaces de contrato, DTOs e nomes/payloads de eventos).
- Somente o **Composition Root** (`src/bootstrap/composition-root.ts`) pode importar `src/modules/<modulo>/index.ts` e `public/http-client.ts`.

### Regra 2 — Isolamento Total de Dados (Database-per-Module)

- Cada módulo possui seu próprio banco SQLite isolado (`data/inventory.db`, `data/finance.db`, `data/orders.db`) criado via `createModuleDatabase('<nome-do-modulo>', ...)`.
- **PROIBIDO**: fazer `JOIN` entre tabelas de módulos diferentes, ler o arquivo `.db` de outro módulo ou criar tabelas compartilhadas entre domínios.

### Regra 3 — Camada `domain/` 100% Pura

- Arquivos em `src/modules/<modulo>/domain/` **NUNCA** podem importar `node:sqlite`, `node:http`, `src/platform/`, `src/bootstrap/`, `application/` ou `infrastructure/`.
- Somente lógica de negócio pura, invariantes, entidades e tipos de `src/shared/` ou `../public/`.

### Regra 4 — Paridade Obrigatória In-Process ↔ HTTP RPC

- Todo método adicionado ou alterado em `src/modules/<modulo>/public/contract.ts` **DEVE** ser atualizado simultaneamente em **3 lugares**:
  1. Serviço local (`application/<modulo>-service.ts`) — modo _In-Process_.
  2. Rota RPC interna (`infrastructure/http-controller.ts` em `/_internal/<modulo>/...`) — servidor remoto.
  3. Adaptador cliente HTTP (`public/http-client.ts`) — cliente remoto.
- Nunca quebre a transparência de localização: um módulo consumidor nunca deve verificar `if (isRemote)` ou importar `fetch` para chamar outro módulo.

### Regra 5 — Compatibilidade com Node.js 24 Type-Stripping (Zero Build)

Este repositório roda TypeScript diretamente no Node 24 (`node src/main.ts`). Portanto:

- Sempre use `import type { ... }` para importações exclusivas de tipos.
- Sempre inclua a extensão `.ts` nos imports relativos (`./product.ts`).
- **NÃO use** `enum`, `namespace` nem _parameter properties_ em construtores (`constructor(private x: number)`). Use objetos `as const` + campos explícitos na classe.
- Valores monetários são **SEMPRE inteiros em centavos** (`amountCents`, `unitPriceCents`). Nunca use ponto flutuante (`19.90`) para dinheiro.

### Regra 6 — Direção de Dependências das Camadas Globais

- `src/shared/` → não depende de nada interno (`platform`, `modules`, `bootstrap`).
- `src/platform/` → pode depender apenas de `src/shared/`. Nunca de `modules/` ou `bootstrap/`.
- `src/modules/<x>/` → pode depender de `src/shared/`, `src/platform/` e `src/modules/<y>/public/`.
- `src/bootstrap/` → única camada que conecta tudo.

---

## 3. Mapa do Repositório

```text
.
├── AGENTS.md                           # Este arquivo (ponto de entrada para agentes de IA)
├── README.md                           # Visão geral, quickstart e comandos
├── Dockerfile                          # Imagem única para monólito ou nós escalados
├── docker-compose.monolith.yml         # Execução em 1 container (Monólito Unificado)
├── docker-compose.scaled.yml           # Execução em 4 serviços escaláveis independentemente
├── docs/
│   ├── architecture/
│   │   ├── OVERVIEW.md                 # Arquitetura geral e diagramas C4/Mermaid
│   │   ├── SCALING_STRATEGY.md         # Como escalar domínios independentemente
│   │   ├── MODULE_BOUNDARIES.md        # Regras de acoplamento e fitness functions
│   │   ├── COMMUNICATION_PATTERNS.md   # Contratos síncronos, eventos e Saga de compensação
│   │   └── AGENT_WORKFLOW.md           # Estratégia de navegação por contexto para IA
│   ├── adr/                            # Architecture Decision Records (0001..0004)
│   └── domains/                        # Especificações de negócio (INVENTORY, FINANCE, ORDERS)
├── src/
│   ├── main.ts                         # Entrypoint HTTP + graceful shutdown
│   ├── bootstrap/
│   │   ├── config.ts                   # Parse de ENABLED_MODULES, *_SERVICE_URL, DATA_DIR
│   │   └── composition-root.ts         # Wiring dinâmico In-Process vs HTTP RPC + Gateway
│   ├── shared/                         # Kernel mínimo (errors, id, money, types)
│   ├── platform/                       # Infra compartilhada (router, sqlite, event-bus, rpc-client, logger)
│   └── modules/
│       ├── inventory/                  # Domínio de Estoque (possui MODULE.md próprio)
│       ├── finance/                    # Domínio Financeiro (possui MODULE.md próprio)
│       └── orders/                     # Domínio de Pedidos / Saga (possui MODULE.md próprio)
├── scripts/
│   ├── demo-monolith.ts                # Demonstração executável no modo monólito
│   └── demo-scaled.ts                  # Demonstração executável no modo 4 nós escalados
└── tests/
    ├── architecture/boundaries.test.ts # Fitness functions estáticas de fronteiras
    ├── unit/domain.test.ts             # Testes unitários de entidades de domínio
    ├── integration/monolith.test.ts    # Testes E2E no modo Monólito Unificado
    └── scaling/independent-scaling.test.ts # Testes E2E escalado, híbrido e multi-réplica
```

Anatomia padrão de cada módulo (`src/modules/<modulo>/`):

```text
src/modules/<modulo>/
├── MODULE.md                           # Contexto local, invariantes, rotas e eventos do módulo
├── index.ts                            # Factory `create<Modulo>Module(...)`
├── public/
│   ├── contract.ts                     # Interface pública, DTOs e constantes de eventos
│   └── http-client.ts                  # Implementação remota via HTTP RPC
├── domain/                             # Entidades puras e regras de negócio
├── application/                        # Serviço de aplicação + interface de repositório
└── infrastructure/                     # Repositório SQLite + rotas HTTP públicas e internas
```

---

## 4. Playbooks para Tarefas Comuns de Agentes

### Playbook A — Adicionar funcionalidade interna em um módulo existente

1. Leia `src/modules/<modulo>/MODULE.md` e `docs/domains/<MODULO>.md`.
2. Implemente a regra de negócio em `domain/`.
3. Atualize a porta `application/repository.ts` e o serviço `application/<modulo>-service.ts`.
4. Atualize a persistência em `infrastructure/sqlite-<modulo>-repository.ts`.
5. Exponha rota HTTP (se aplicável) em `infrastructure/http-controller.ts`.
6. Adicione testes unitários em `tests/unit/` e de integração em `tests/integration/`.
7. Atualize `MODULE.md` se adicionou novas rotas, regras ou tabelas.
8. Execute `npm test`.

### Playbook B — Alterar ou adicionar operação em contrato entre módulos

1. Atualize a interface e DTOs em `src/modules/<alvo>/public/contract.ts`.
2. Implemente o método em `src/modules/<alvo>/application/<alvo>-service.ts`.
3. Registre a rota RPC interna `/_internal/<alvo>/<operacao>` em `src/modules/<alvo>/infrastructure/http-controller.ts`.
4. Implemente o mesmo método no adaptador `src/modules/<alvo>/public/http-client.ts`.
5. Consuma o método no módulo chamador usando apenas o `Contract` injetado.
6. Teste **obrigatoriamente** tanto no modo monólito (`npm run test:integration`) quanto no modo escalado (`npm run test:scaling`).

### Playbook C — Criar um novo módulo de domínio (ex.: `shipping`)

1. Adicione `'shipping'` em `DOMAIN_MODULE_NAMES` (`src/shared/types.ts`).
2. Crie a estrutura completa em `src/modules/shipping/` com `MODULE.md`, `index.ts`, `public/contract.ts`, `public/http-client.ts`, `domain/`, `application/`, `infrastructure/`.
3. Crie a variável de ambiente `SHIPPING_SERVICE_URL` em `src/bootstrap/config.ts`.
4. Conecte o módulo no `src/bootstrap/composition-root.ts` (tanto local quanto remoto/proxy).
5. Documente em `docs/domains/SHIPPING.md` e atualize `docker-compose.scaled.yml`.
6. Execute `npm test` — o teste `tests/architecture/boundaries.test.ts` validará automaticamente toda a estrutura do novo módulo.

---

## 5. Fluxo de desenvolvimento e Quality Gate

### Da branch ao merge

1. Trabalhe em uma branch separada. Para uma tarefa nova, crie a branch a partir da `main` atualizada. **Push direto na `main` é bloqueado.**
2. No ambiente local com Node.js 24, execute `npm ci` para instalar as dependências e ativar o Husky. A cada commit, o [hook de pré-commit](.husky/pre-commit) executa `npm run check` em todo o projeto, inclusive em arquivos fora do stage. Ele verifica o código sem editar arquivos e dispensa banco e navegador.
3. Antes de concluir a tarefa, execute `npm run quality`. Corrija as falhas e repita a verificação. Revise o diff antes de enviar a branch.
4. Envie a branch ao remoto e abra um pull request (PR) para a `main`. Se o CI falhar, corrija na mesma branch e envie outro commit para atualizar o PR.
5. Aguarde o sucesso do check **`quality`** do GitHub Actions antes do merge. A [proteção da main](https://github.com/SidenirJr/monolito-modular-teste-ia/rules/30656121) exige PR e bloqueia o merge enquanto o check estiver pendente ou com falha. A regra vale também para administradores e permite o merge sem aprovação de outro revisor.

O [workflow Quality Gate](.github/workflows/ci.yml) roda nos PRs e nos pushes à `main` após o merge. O job `quality` executa `npm run check`, testes de arquitetura e unitários, inicia o PostgreSQL para integração e escala e instala o Chromium para os testes E2E. Preserve o nome do job enquanto a proteção exigir esse check.

### Regras de qualidade do código

- **Tipos** — O [TypeScript](tsconfig.json) usa `strict` e `noImplicitAny`. O [Biome](biome.json) rejeita `any` explícito e asserções de não nulidade como `valor!`. Para dados externos, use `unknown` e valide o valor antes de usá-lo. APIs que já retornam `any` podem escapar dessas verificações.
- **Código sem uso** — Remova imports, variáveis locais e parâmetros dispensáveis. Se uma assinatura exigir um parâmetro que a implementação ignora, use o prefixo `_`, como em `_request`. O compilador habilita `noUnusedLocals` e `noUnusedParameters`.
- **Imports e formatação** — Use `import type` para tipos e mantenha os imports organizados. O Biome centraliza lint e formatação. Em TypeScript, use dois espaços de indentação, largura de referência de 100 colunas, aspas simples, ponto e vírgula e vírgulas finais onde permitido.
- **Falhas** — Avisos do Biome também bloqueiam `npm run check`. Corrija a causa e execute o comando novamente. Se usar `npm run lint:fix` ou `npm run format`, revise as mudanças e adicione os arquivos corrigidos ao stage antes de repetir o commit.

### Verificação local obrigatória

Para o **Quality Gate completo**, prepare o Chromium e os bancos PostgreSQL de teste. Se os bancos já estiverem disponíveis, pule a etapa do Docker Compose.

```bash
npx playwright install chromium
docker compose -f docker-compose.monolith.yml up --build --wait postgres
npm run quality
```

Para investigar uma falha, execute a etapa correspondente nos [scripts do projeto](package.json).

```bash
# 1. Qualidade estática (Biome + TypeScript)
npm run check              # Mesma verificação do pré-commit e da etapa estática do CI
npm run format             # Aplica a formatação do Biome
npm run lint               # Linter estático (biome lint)
npm run format:check       # Verificação de formatação (biome format)
npm run lint:fix           # Corrige automaticamente formatação e lint
npm run typecheck          # Verificação estrita de tipos (tsc --noEmit)

# 2. Testes Node (Arquitetura, Unitários, Integração e Escalabilidade)
npm test                   # Roda arch + unit + integration + scaling
npm run test:arch          # Verifica fronteiras entre módulos e pureza de domínio
npm run test:unit          # Testa entidades, invariantes e utilitários
npm run test:integration   # Testa módulos com PostgreSQL real, API REST e Saga entre módulos
npm run test:scaling       # Testa nós isolados (HTTP RPC), modo híbrido e múltiplas réplicas

# 3. Testes End-to-End com Playwright (Browser Chromium + API + Topologia Escalada)
npm run test:e2e

# 4. Demonstrações opcionais, fora do Quality Gate
npm run demo:monolith
npm run demo:scaled
```

---

## 6. Anti-Padrões (O que NÃO fazer)

- ❌ **NÃO** importe `SqliteInventoryRepository` ou `InventoryService` dentro de `orders` ou `finance`.
- ❌ **NÃO** coloque lógica de negócio em `src/shared/` ou `src/platform/`.
- ❌ **NÃO** crie uma conexão SQLite compartilhada entre módulos.
- ❌ **NÃO** adicione bibliotecas de **runtime** (`dependencies`) no `package.json` sem justificativa clara (o runtime permanece zero-dependency sobre Node 24; apenas ferramentas de qualidade/teste ficam em `devDependencies`).
- ❌ **NÃO** altere `public/contract.ts` sem atualizar `public/http-client.ts` e `register<Module>InternalRoutes`.
- ❌ **NÃO** use números decimais (`number` com fração) para valores financeiros; use sempre inteiros em centavos (`*Cents`).
- ❌ **NÃO** ignore erros do Biome (`lint`/`format:check`) ou do `tsc --noEmit`.

---

## 7. Agent Skills Instaladas e Compatibilidade Multi-IA

Este repositório traz **10 skills curadas** do catálogo [Tech Leads Club — Agent Skills](https://github.com/tech-leads-club/agent-skills) (licença CC-BY-4.0; atribuição completa em `.agents/skills/ATTRIBUTION.md`), instaladas em **fonte única de verdade** (`.agents/skills/`) com symlinks relativos para compatibilidade nativa com todas as principais ferramentas de IA:

- **Fonte canônica**: `.agents/skills/` + `AGENTS.md`
- **Claude Code**: `.claude/skills/` + `CLAUDE.md`
- **OpenAI Codex**: `.agents/skills/` + `.codex/skills/` + `AGENTS.md`
- **Gemini CLI / Antigravity**: `.agents/skills/` + `.gemini/skills/` + `.agent/skills/` + `GEMINI.md`
- **Cursor**: `.cursor/skills/` + `.cursor/rules/project-architecture.mdc` + `AGENTS.md`
- **GitHub Copilot**: `.github/skills/` + `.github/copilot-instructions.md`
- **Windsurf**: `.windsurf/skills/` + `AGENTS.md`

| Skill                               | Quando usar                                                                                                                                                      |
| :---------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tlc-spec-driven`                   | Planejar e implementar features complexas/médias em fatias verticais (`Specify → Design → Tasks → Execute`) com gates determinísticos e verificador independente |
| `tlc-spec-lean`                     | Fluxo enxuto de planejamento e execução (`Plan → Build → Review`) com critérios EARS e revisão independente                                                      |
| `coding-guidelines`                 | Diretrizes comportamentais para alterações cirúrgicas, simplicidade e verificação orientada a metas                                                              |
| `evolutionary-modular-architecture` | Projetar/evoluir módulos, fronteiras lógicas vs físicas, Anti-Corruption Layer, outbox e resiliência                                                             |
| `modular-design-principles`         | Validar os 10 princípios de design modular e decidir quando dividir ou mesclar contextos                                                                         |
| `tactical-ddd`                      | Revisar e refatorar modelos de domínio em `domain/` (evitar modelos anêmicos; usar Entities, Value Objects e Aggregates ricos)                                   |
| `coupling-analysis`                 | Analisar acoplamento 3D (Força, Distância, Volatilidade) entre módulos antes de escalar ou extrair domínios                                                      |
| `create-adr`                        | Documentar novas decisões arquiteturais em `docs/adr/` (formato MADR/Nygard)                                                                                     |
| `the-judge`                         | Fazer code review de PRs/branches baseado em evidência (executando o Quality Gate antes)                                                                         |
| `playwright-skill`                  | Criar e executar automações e validações de navegador com Playwright                                                                                             |

> A integridade das skills e de todos os symlinks multi-IA é verificada automaticamente em `tests/architecture/agent-skills.test.ts` (`npm run test:arch`).
