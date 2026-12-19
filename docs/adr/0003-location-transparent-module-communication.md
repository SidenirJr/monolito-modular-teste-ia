# ADR 0003 — Comunicação Transparente de Localização (In-Process ↔ HTTP RPC)

- **Status**: Aceito
- **Data**: 2026-12-19

## Contexto

Se um módulo chamar outro diretamente via classe concreta (`InventoryService`), ele fica preso à execução no mesmo processo. Se sempre chamar via HTTP, pagamos latência de rede e complexidade mesmo quando estamos rodando em um único processo.

## Decisão

Toda comunicação síncrona entre módulos ocorre exclusivamente através de **interfaces de contrato público** (`src/modules/<alvo>/public/contract.ts`).

Cada módulo fornece **duas implementações** do mesmo contrato:

1. **In-Process**: o próprio `<Modulo>Service` (`application/`), usado quando ambos os módulos estão no mesmo processo.
2. **Remoto (HTTP RPC)**: `Http<Modulo>Client` (`public/http-client.ts`), que invoca `POST /_internal/<modulo>/<operacao>` e reconstrói erros de domínio (`NotFoundError`, `DomainRuleError`, etc.) de forma transparente.

O **Composition Root** (`src/bootstrap/composition-root.ts`) escolhe automaticamente qual implementação injetar conforme a configuração de implantação.

## Consequências

### Positivas

- Zero alteração no código de domínio ou aplicação ao alternar entre Monólito e Domínios Escalados.
- Latência ~0ms no modo monólito e isolamento completo no modo distribuído.
- Mesma suíte de regras de negócio testável tanto _In-Process_ quanto via rede.

### Trade-offs / Custos

- Toda nova operação no contrato público deve ser exposta tanto no serviço quanto no adaptador HTTP RPC (`public/http-client.ts` e `register*InternalRoutes`).
