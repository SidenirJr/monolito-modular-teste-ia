# ADR 0001 — Adoção da Arquitetura de Monólito Modular

- **Status**: Aceito
- **Data**: 2026-12-19

## Contexto

Precisamos construir um sistema multi-domínio (Estoque, Financeiro e Pedidos) que mantenha alta velocidade de desenvolvimento, baixo custo operacional inicial e facilidade de compreensão por humanos e agentes de IA, **sem abrir mão** da capacidade de escalar ou extrair domínios individualmente conforme o crescimento.

## Decisão

Adotaremos um **Monólito Modular** com:

1. Separação vertical por domínio em `src/modules/<dominio>/`.
2. Arquitetura limpa (Hexagonal/Clean) dentro de cada módulo (`public/`, `domain/`, `application/`, `infrastructure/`).
3. Fronteiras verificadas automaticamente por _Fitness Functions_ em `tests/architecture/boundaries.test.ts`.

## Consequências

### Positivas

- Deploy único e depuração simples por padrão (`ENABLED_MODULES=all`).
- Refatoração segura com tipagem forte de ponta a ponta.
- Contexto reduzido e previsível para agentes de IA trabalharem em um módulo isolado.
- Caminho natural e barato para escalonamento independente ou extração futura para microsserviços.

### Trade-offs / Custos

- Exige disciplina na manutenção das fronteiras (mitigado por testes automatizados no CI).
- Cada módulo precisa manter seus contratos públicos explícitos em `public/contract.ts`.
