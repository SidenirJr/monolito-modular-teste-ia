# Imagem PostgreSQL customizada para o Monólito Modular.
# Provisiona automaticamente 3 bancos e 3 usuários isolados (Database-per-Module):
#   - inventory_db (inventory_user / inventory_pass)
#   - finance_db   (finance_user   / finance_pass)
#   - orders_db    (orders_user    / orders_pass)
FROM postgres:17-alpine

ENV POSTGRES_USER=erp_admin
ENV POSTGRES_PASSWORD=erp_admin_pass
ENV POSTGRES_DB=postgres

COPY init-databases.sql /docker-entrypoint-initdb.d/01-init-databases.sql

EXPOSE 5432

HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=10 \
  CMD pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" || exit 1
