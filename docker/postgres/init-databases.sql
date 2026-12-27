-- Isolamento Database-per-Module no PostgreSQL:
-- Cada módulo de domínio recebe seu próprio banco de dados e credenciais exclusivas.
-- Um módulo não consegue conectar nem consultar tabelas de outro domínio.

CREATE USER inventory_user WITH PASSWORD 'inventory_pass';
CREATE DATABASE inventory_db OWNER inventory_user;
REVOKE ALL ON DATABASE inventory_db FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE inventory_db TO inventory_user;

CREATE USER finance_user WITH PASSWORD 'finance_pass';
CREATE DATABASE finance_db OWNER finance_user;
REVOKE ALL ON DATABASE finance_db FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE finance_db TO finance_user;

CREATE USER orders_user WITH PASSWORD 'orders_pass';
CREATE DATABASE orders_db OWNER orders_user;
REVOKE ALL ON DATABASE orders_db FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE orders_db TO orders_user;

\connect inventory_db
ALTER SCHEMA public OWNER TO inventory_user;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO inventory_user;

\connect finance_db
ALTER SCHEMA public OWNER TO finance_user;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO finance_user;

\connect orders_db
ALTER SCHEMA public OWNER TO orders_user;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO orders_user;
