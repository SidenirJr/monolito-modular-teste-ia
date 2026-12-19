# Fronteiras entre Módulos (Module Boundaries & Fitness Functions)

Em um Monólito Modular, a disciplina arquitetural não pode depender apenas de boa vontade ou code review manual. Sem barreiras automatizadas, um monólito modular degrada rapidamente para um "Big Ball of Mud".

---

## 1. Matriz de Dependências Permitidas

| Origem \ Destino                | `shared/` | `platform/` | `modules/A/public/` |       `modules/A/(domain\|app\|infra)`       | `modules/B/public/` | `modules/B/(domain\|app\|infra)` | `bootstrap/` |
| :------------------------------ | :-------: | :---------: | :-----------------: | :------------------------------------------: | :-----------------: | :------------------------------: | :----------: |
| **`shared/`**                   |    ✅     |     ❌      |         ❌          |                      ❌                      |         ❌          |                ❌                |      ❌      |
| **`platform/`**                 |    ✅     |     ✅      |         ❌          |                      ❌                      |         ❌          |                ❌                |      ❌      |
| **`modules/A/domain/`**         |    ✅     |     ❌      |         ✅          |               Apenas `domain/`               |         ❌          |                ❌                |      ❌      |
| **`modules/A/application/`**    |    ✅     |     ✅      |         ✅          |          `domain/`, `application/`           |         ✅          |         ❌ **PROIBIDO**          |      ❌      |
| **`modules/A/infrastructure/`** |    ✅     |     ✅      |         ✅          | `domain/`, `application/`, `infrastructure/` |         ✅          |         ❌ **PROIBIDO**          |      ❌      |
| **`bootstrap/`**                |    ✅     |     ✅      |         ✅          |              Apenas `index.ts`               |         ✅          |        Apenas `index.ts`         |      ✅      |

---

## 2. Política do Shared Kernel (`src/shared/`)

O maior vetor de acoplamento oculto em monólitos é transformar `shared/` em uma "gaveta de bagunça" com entidades de negócio.

**O que PODE entrar em `src/shared/`:**

- Tipos base de erro (`AppError`, `ValidationError`, `NotFoundError`, `ConflictError`, `DomainRuleError`).
- Utilitários primitivos sem regra de negócio (`generateId`, `assertValidCents`).
- Tipos de contrato de envelope (`DomainEvent`, `ExecutionContext`, `DomainModuleName`).

**O que NUNCA pode entrar em `src/shared/`:**

- Entidades (`Product`, `Account`, `Order`).
- DTOs específicos de um domínio.
- Regras de cálculo de negócio (descontos, impostos, limite de crédito).
- Acesso a banco de dados ou HTTP.

---

## 3. Isolamento de Persistência

- Cada módulo chama `createModuleDatabase('<proprio-modulo>', ...)` exclusivamente dentro do seu `index.ts`.
- Cada arquivo de banco (`inventory.db`, `finance.db`, `orders.db`) pertence exclusivamente a um único domínio.
- Referências entre domínios são feitas **apenas por IDs opacos** (`orderId`, `customerId`, `sku`, `reservationId`, `paymentId`), nunca por Foreign Keys SQL entre bancos.

---

## 4. Fitness Functions Automatizadas (`tests/architecture/boundaries.test.ts`)

O comando `npm run test:arch` executa análise estática sobre todos os arquivos `.ts` do repositório e falha o build imediatamente se detectar:

1. **Estrutura incompleta de módulo**: todo módulo listado em `DOMAIN_MODULE_NAMES` precisa ter `MODULE.md`, `index.ts`, `public/contract.ts` e `public/http-client.ts`.
2. **Importação de internals de outro módulo**: qualquer import de `src/modules/<B>/...` cujo segundo segmento não seja `public/`.
3. **Poluição da camada `domain/`**: importação de `node:sqlite`, `node:http`, `platform/`, `bootstrap/`, `application/` ou `infrastructure/` dentro de `domain/`.
4. **Inversão de dependência global**: `shared/` importando `platform/`, ou `platform/` importando `modules/` ou `bootstrap/`.
5. **Violação de propriedade de banco**: um módulo `A` chamando `createModuleDatabase('B')`.
