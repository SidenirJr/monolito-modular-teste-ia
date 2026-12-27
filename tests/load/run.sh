#!/usr/bin/env bash
set -euo pipefail
mode=${1:-deposit}
replicas=${REPLICAS:-2}
[[ $replicas =~ ^([1-9]|1[0-6])$ ]] || { echo "REPLICAS deve ser de 1 a 16" >&2; exit 1; }
export FINANCE_STATS_PORT=${LOAD_STATS_PORT:-8405}
compose=(docker compose -p "finance-load-$$" -f docker-compose.load.yml)
trap '"${compose[@]}" down --volumes --rmi local' EXIT
"${compose[@]}" up --build --wait --scale finance="$replicas" gateway
mapfile -t containers < <("${compose[@]}" ps -q finance)
[[ ${#containers[@]} == "$replicas" ]]
ids=$(docker inspect -f '{{.Config.Hostname}}' "${containers[@]}" | paste -sd, -)
echo "Finance: $ids"
echo "HAProxy http://localhost:$FINANCE_STATS_PORT/ • k6 http://localhost:${DASHBOARD_PORT:-5665}"
mkdir -p load-results
prefix=${2:-finance-$(date +%Y%m%d-%H%M%S)}
report="$prefix-$mode-${replicas}x"
echo "Relatório load-results/$report.html"
"${compose[@]}" run --rm --service-ports --user "$(id -u):$(id -g)" \
  -e "K6_WEB_DASHBOARD_EXPORT=/reports/$report.html" \
  -e "K6_SUMMARY_EXPORT=/reports/$report.json" \
  -e "INSTANCE_IDS=$ids" -e "MODE=$mode" k6
