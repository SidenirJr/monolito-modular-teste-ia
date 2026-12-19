# ADR 0004 — Implantação Seletiva de Módulos para Escala Independente

- **Status**: Aceito
- **Data**: 2026-12-19

## Contexto

Um requisito central do projeto é conseguir **escalar cada domínio individualmente** (por exemplo, subir 3 réplicas de `inventory` ou isolar `finance`) sem precisar quebrar o repositório em múltiplos microsserviços antecipadamente.

## Decisão

Adotamos o padrão de **Implantação Seletiva de Módulos (Selective Module Boot)** controlado por variáveis de ambiente:

- `ENABLED_MODULES=all` → inicia todos os módulos em um único processo (Monólito Unificado).
- `ENABLED_MODULES=inventory` (ou `finance`, `orders`) → inicia **somente** aquele domínio, expondo suas rotas públicas `/api/<modulo>/*` e internas `/_internal/<modulo>/*`.
- `ENABLED_MODULES=inventory,orders` → modo Híbrido (parte local, parte remota).
- `ENABLED_MODULES=gateway` → sobe um Edge Router que encaminha `/api/<modulo>/*` para os nós remotos configurados em `*_SERVICE_URL`.

Uma única imagem Docker (`Dockerfile`) serve para todos os perfis de implantação, demonstrado em `docker-compose.monolith.yml` e `docker-compose.scaled.yml`.

## Consequências

### Positivas

- Escala horizontal e alocação de CPU/RAM independentes por domínio com o mesmo artefato de build.
- Permite migração gradual (extrair 1 domínio por vez) sem "Big Bang Rewrite".
- Endpoint `/topology` permite inspecionar em runtime exatamente quais links estão `in-process` e quais estão `http-rpc`.

### Trade-offs / Custos

- Em ambientes com múltiplas réplicas de um mesmo domínio, o storage de produção deve ser compartilhado dentro daquele domínio (ex.: PostgreSQL dedicado para `inventory`, e não disco local efêmero por container).
