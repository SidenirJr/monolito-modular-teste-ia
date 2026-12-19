# ADR 0002 — Banco de Dados Isolado por Módulo (Database-per-Module)

- **Status**: Aceito
- **Data**: 2026-12-19

## Contexto

Em monólitos tradicionais, o principal obstáculo que impede escalar ou separar um domínio é o **acoplamento no banco de dados** (JOINs entre tabelas de domínios diferentes, Foreign Keys cruzadas e escrita direta em tabelas de outro time).

## Decisão

Cada módulo de domínio possui sua **própria instância/arquivo de banco de dados** (`inventory.db`, `finance.db`, `orders.db`), criada exclusivamente via `createModuleDatabase('<modulo>', ...)` dentro do `index.ts` do próprio módulo.

- Referências entre domínios usam apenas **IDs opacos** (`orderId`, `customerId`, `sku`).
- Não existem transações SQL distribuídas entre módulos; fluxos multi-domínio usam **Saga com Compensação** e idempotência.

## Consequências

### Positivas

- Cada domínio pode ser movido para seu próprio servidor/container sem migração ou quebra de schema.
- Cada domínio pode evoluir seu schema, índices ou até engine de banco (SQL, NoSQL) de forma independente.
- O teste `tests/architecture/boundaries.test.ts` garante que nenhum módulo abra o banco de outro.

### Trade-offs / Custos

- Consultas que combinam dados de vários domínios exigem composição via contratos/API ou projeções orientadas a eventos (CQRS/Read Models).
- Exige implementação de compensações (Saga) para manter consistência entre domínios.
