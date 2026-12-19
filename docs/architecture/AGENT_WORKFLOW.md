# Fluxo de Trabalho Otimizado para Agentes de IA (Agent Workflow)

Um dos maiores benefícios de um **Monólito Modular** na era de engenharia assistida por IA é o **isolamento cognitivo (Context Scoping)**: um agente de IA consegue entender, alterar e validar um domínio inteiro carregando apenas uma fração mínima do repositório na janela de contexto.

---

## 1. Estratégia de Leitura Progressiva (Minimal Context Loading)

Em vez de ler todo o repositório, agentes de IA devem seguir esta ordem de leitura:

```mermaid
flowchart TD
    Start["Nova tarefa recebida"] --> ReadAgents["1. Ler AGENTS.md<br/>(Regras globais + Mapa)"]
    ReadAgents --> Scope{"A tarefa toca<br/>1 módulo ou vários?"}

    Scope -- "Apenas 1 módulo (ex: inventory)" --> ReadLocal["2. Ler src/modules/inventory/MODULE.md<br/>+ docs/domains/INVENTORY.md"]
    ReadLocal --> EditLocal["3. Editar apenas src/modules/inventory/**"]

    Scope -- "Múltiplos módulos / Contrato" --> ReadContracts["2. Ler MODULE.md dos módulos envolvidos<br/>+ SOMENTE public/contract.ts"]
    ReadContracts --> EditContract["3. Atualizar Contract + Service + Internal RPC + HttpClient"]

    EditLocal --> Verify["4. Rodar npm test<br/>(inclui test:arch e test:scaling)"]
    EditContract --> Verify
```

### Por que isso reduz alucinações e regressões?

- O arquivo `MODULE.md` em cada módulo resume **tabelas, invariantes, rotas, contrato público e eventos** em menos de 70 linhas.
- O agente nunca precisa ler a implementação interna de `finance` para consumir `FinanceContract` dentro de `orders`.
- O teste estático `tests/architecture/boundaries.test.ts` funciona como **guardrail determinístico**: se o agente tentar um "atalho" importando um repositório interno de outro módulo, o teste falha imediatamente com mensagem clara indicando o arquivo e a linha conceitual violada.

---

## 2. Checklist de Auto-Verificação para Agentes

Antes de finalizar uma tarefa, o agente deve verificar:

- [ ] **Fronteiras preservadas**: nenhum import cruzado fora de `public/`.
- [ ] **Domínio puro**: nenhum import de SQLite/HTTP dentro de `domain/`.
- [ ] **Paridade de transporte**: toda mudança em `public/contract.ts` foi refletida em `application/*-service.ts`, `infrastructure/http-controller.ts` (`/_internal/*`) e `public/http-client.ts`.
- [ ] **Tipagem compatível com Node 24**: `import type`, extensões `.ts`, sem `enum`, sem _parameter properties_.
- [ ] **Dinheiro em centavos**: nenhum cálculo financeiro com ponto flutuante.
- [ ] **Documentação sincronizada**: `MODULE.md` e `docs/domains/*.md` atualizados se rotas, eventos ou regras mudaram.
- [ ] **Qualidade estática verde**: `npm run lint`, `npm run format:check` e `npm run typecheck` sem erros.
- [ ] **Testes verdes**: `npm run quality` passou 100% (arquitetura, unitários, integração, escalabilidade multi-nó e E2E Playwright).

---

## 3. Como Delegar Tarefas em Paralelo para Múltiplos Agentes

Por causa do isolamento estrito por pasta e banco de dados, múltiplos agentes podem trabalhar **simultaneamente sem conflito de merge**:

- **Agente 1** trabalha exclusivamente em `src/modules/inventory/` e `tests/unit/`.
- **Agente 2** trabalha exclusivamente em `src/modules/finance/` e `tests/unit/`.
- **Agente 3** integra ambos em `src/modules/orders/` consumindo apenas os contratos acordados previamente em `public/contract.ts`.
