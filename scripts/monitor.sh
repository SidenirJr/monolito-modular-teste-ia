#!/usr/bin/env bash
set -euo pipefail
credentials=data/monitoring/grafana.env
if [[ ! -f "$credentials" ]]; then
  mkdir -p data/monitoring
  (umask 077; printf 'GRAFANA_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)" > "$credentials")
fi
mkdir -p data/monitoring/targets
if [[ $1 == up ]]; then
  docker network inspect erp-metrics >/dev/null 2>&1 || docker network create --internal erp-metrics >/dev/null
fi
docker compose --env-file "$credentials" -f docker-compose.monitoring.yml "$@"
if [[ $1 == up ]]; then
  bash scripts/monitor-targets.sh
fi
