#!/usr/bin/env bash
set -euo pipefail
export VUS=${VUS:-32} DEPOSITS=${DEPOSITS:-5000} PEAK_RPS=${PEAK_RPS:-1000} STAGE=${STAGE:-10s}
multi=${REPLICAS:-3}
[[ $multi =~ ^([2-9]|1[0-6])$ ]] || { echo "Use REPLICAS entre 2 e 16" >&2; exit 1; }
prefix="compare-$(date +%Y%m%d-%H%M%S)"
status=0
for mode in read deposit; do
  for count in 1 "$multi"; do
    echo "=== $mode • $count réplica(s) ==="
    REPLICAS=$count bash tests/load/run.sh "$mode" "$prefix" || status=1
  done
done
node tests/load/report.js "$prefix" "$multi"
exit "$status"
