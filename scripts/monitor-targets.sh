#!/usr/bin/env bash
# Somente containers instrumentados deste checkout. O Prometheus não precisa do socket Docker.
set -euo pipefail
dir=data/monitoring/targets
tmp=$(mktemp "$dir/targets.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf '[' > "$tmp"
separator=''
rows=$(docker ps --filter "label=com.docker.compose.project.working_dir=$PWD" \
  --filter label=erp.metrics.port \
  --format '{{.Names}} {{.Label "com.docker.compose.project"}} {{.Label "com.docker.compose.service"}} {{.Label "erp.metrics.port"}}')
while read -r name project service port; do
  [[ -n "$name" ]] || continue
  if [[ $(docker inspect -f '{{if index .NetworkSettings.Networks "erp-metrics"}}yes{{end}}' "$name") != yes ]]; then
    docker network connect erp-metrics "$name"
  fi
  printf '%s{"targets":["%s:%s"],"labels":{"project":"%s","service":"%s","replica":"%s"}}' \
    "$separator" "$name" "$port" "$project" "$service" "$name" >> "$tmp"
  separator=,
done <<< "$rows"
printf ']\n' >> "$tmp"
chmod 644 "$tmp"
mv "$tmp" "$dir/erp.json"
