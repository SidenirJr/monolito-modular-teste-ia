#!/usr/bin/env bash
set -euo pipefail
mode=${1:-deposit}
replicas=${REPLICAS:-2}
[[ $replicas =~ ^([1-9]|1[0-6])$ ]] || { echo "REPLICAS deve ser de 1 a 16" >&2; exit 1; }
export FINANCE_STATS_PORT=${LOAD_STATS_PORT:-8405}
mkdir -p load-results
npm run load:dashboard
project="finance-load-$$"
compose=(docker compose -p "$project" -f docker-compose.load.yml)
if [[ $mode == simulation ]]; then
  npm run monitor:up
  compose+=(-f docker-compose.simulation.yml)
fi
cleanup() {
  "${compose[@]}" down --volumes --rmi local
  if [[ -n ${grafana:-} ]]; then bash scripts/monitor-targets.sh; fi
}
trap cleanup EXIT
"${compose[@]}" up --build --wait --scale finance="$replicas" gateway
mapfile -t containers < <("${compose[@]}" ps -q finance)
[[ ${#containers[@]} == "$replicas" ]]
ids=$(docker inspect -f '{{.Config.Hostname}}' "${containers[@]}" | paste -sd, -)
echo "Finance: $ids"
echo "HAProxy http://localhost:$FINANCE_STATS_PORT/ • k6 http://localhost:${DASHBOARD_PORT:-5665}"
if [[ -n $(docker ps -q --filter label=com.docker.compose.project=erp-monitoring --filter label=com.docker.compose.service=grafana) ]]; then
  bash scripts/monitor-targets.sh
  grafana="http://localhost:3030/d/erp-containers/containers?var-project=$project"
  start=$(date +%s)
  echo "Grafana $grafana&from=now-5m&to=now"
  for dashboard in http rpc business; do
    echo "http://localhost:3030/d/erp-$dashboard/$dashboard?var-project=$project&from=now-5m&to=now"
  done
fi
prefix=${2:-finance-$(date +%Y%m%d-%H%M%S)}
report="$prefix-$mode-${replicas}x"
echo "Relatório load-results/$report.html"
"${compose[@]}" run --rm --use-aliases --user "$(id -u):$(id -g)" \
  -e "K6_WEB_DASHBOARD_EXPORT=/reports/$report.html" \
  -e "K6_SUMMARY_EXPORT=/reports/$report.json" \
  -e "INSTANCE_IDS=$ids" -e "MODE=$mode" k6
if [[ -n ${grafana:-} ]]; then
  echo "Histórico no Grafana $grafana&from=${start}000&to=$(date +%s)000"
fi
