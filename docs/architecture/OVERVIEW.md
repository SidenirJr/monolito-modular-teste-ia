# Visão Geral da Arquitetura (Architecture Overview)

Este documento descreve a arquitetura estrutural do **Monólito Modular**, explicando como os módulos de domínio são organizados internamente, como se comunicam e como o **Composition Root** permite alternar dinamicamente entre execução unificada e escalabilidade independente por domínio.

---

## 1. Princípios Fundamentais

1. **Alinhamento por Domínio (Vertical Slices / Bounded Contexts)**: o código é organizado por capacidade de negócio (`inventory`, `finance`, `orders`), e não por camadas técnicas globais (`controllers/`, `services/`, `models/`).
2. **Baixo Acoplamento e Alta Coesão**: cada módulo encapsula seu domínio, casos de uso, persistência e rotas HTTP.
3. **Contratos Explícitos**: interações entre módulos passam exclusivamente por interfaces em `public/contract.ts` ou eventos de domínio assíncronos.
4. **Isolamento de Dados**: cada domínio é dono exclusivo do seu banco de dados (`<modulo>.db`).
5. **Transparência de Localização**: o código de negócio desconhece se uma dependência está no mesmo processo (_In-Process_) ou em outro container (_HTTP RPC_).

---

## 2. Diagrama de Arquitetura de Componentes

```mermaid
flowchart TB
    subgraph Entrypoint["Camada de Entrada"]
        MAIN["src/main.ts"]
        CFG["src/bootstrap/config.ts"]
        CR["src/bootstrap/composition-root.ts"]
    end

    subgraph Platform["Camada de Plataforma (src/platform/)"]
        ROUTER["HttpRouter + Proxy"]
        BUS["HybridEventBus"]
        DBFACTORY["createModuleDatabase()"]
        RPC["invokeRemoteModuleRpc()"]
    end

    subgraph Shared["Shared Kernel Mínimo (src/shared/)"]
        ERR["AppError / DomainRuleError"]
        MONEY["money.ts (centavos)"]
        TYPES["DomainEvent / ModuleNames"]
    end

    subgraph Modules["Módulos de Domínio (src/modules/)"]
        INV["inventory<br/>(public/ | domain/ | app/ | infra/)"]
        FIN["finance<br/>(public/ | domain/ | app/ | infra/)"]
        ORD["orders<br/>(public/ | domain/ | app/ | infra/)"]
    end

    MAIN --> CFG
    MAIN --> CR
    CR --> ROUTER
    CR --> BUS
    CR --> INV
    CR --> FIN
    CR --> ORD

    ORD -- "somente public/contract.ts" --> INV
    ORD -- "somente public/contract.ts" --> FIN

    INV --> Platform
    FIN --> Platform
    ORD --> Platform
    Platform --> Shared
    Modules --> Shared
```

---

## 3. Anatomia Interna de um Módulo (Clean / Hexagonal Architecture)

Cada módulo segue exatamente a mesma estrutura interna de 4 zonas:

```mermaid
flowchart LR
    HTTP["infrastructure/http-controller.ts<br/>(REST + RPC Interno)"] --> APP["application/*-service.ts<br/>(Casos de Uso)"]
    CLIENT["public/http-client.ts<br/>(Adaptador Remoto)"] -. "implementa" .-> CONTRACT["public/contract.ts<br/>(Fronteira Pública)"]
    APP -. "implementa" .-> CONTRACT
    APP --> DOMAIN["domain/*.ts<br/>(Entidades & Invariantes Puras)"]
    APP --> PORT["application/repository.ts<br/>(Porta de Persistência)"]
    SQLITE["infrastructure/sqlite-*-repository.ts<br/>(Adaptador SQLite Isolado)"] -. "implementa" .-> PORT
```

| Camada                | Responsabilidade                                                                              | Pode importar                                                              |
| :-------------------- | :-------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- |
| **`public/`**         | Contrato público (interface, DTOs, eventos) e adaptador HTTP RPC.                             | `shared/`, `platform/transport/`                                           |
| **`domain/`**         | Entidades, Value Objects e invariantes puras de negócio.                                      | Apenas `shared/` e `public/` próprio                                       |
| **`application/`**    | Casos de uso, orquestração de transações locais, publicação de eventos, porta de repositório. | `domain/`, `public/` (próprio e de outros módulos), `platform/`, `shared/` |
| **`infrastructure/`** | SQLite repository, controllers HTTP públicos (`/api/...`) e internos (`/_internal/...`).      | `application/`, `domain/`, `public/`, `platform/`, `shared/`               |

---

## 4. O Papel do Composition Root (`src/bootstrap/composition-root.ts`)

O **Composition Root** é o único componente com visão global do sistema. Na inicialização:

1. Lê `ENABLED_MODULES` e `*_SERVICE_URL` de `config.ts`.
2. Instancia somente os módulos habilitados neste processo.
3. Para módulos que dependem de outros (ex.: `orders` depende de `inventory` e `finance`):
   - Se o módulo alvo está ativo localmente → injeta o serviço local diretamente (**In-Process**).
   - Se o módulo alvo está remoto → injeta `HttpInventoryClient` / `HttpFinanceClient` (**HTTP RPC**).
4. Registra rotas públicas, rotas RPC internas (`/_internal/<modulo>/*`) e receptor de eventos (`/_internal/events`).
5. Em modo `gateway` ou `hybrid`, ativa proxy reverso automático (`/api/<modulo>/*`) para os módulos remotos.
6. Expõe `/health` e `/topology` para observabilidade em tempo real.
