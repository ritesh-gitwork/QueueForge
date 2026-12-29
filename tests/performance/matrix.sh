#!/usr/bin/env bash
# Explicitly opt in to scaling and the worker-kill experiment on a disposable stack.
set -euo pipefail
: "${QUEUEFORGE_BENCH_PROJECT:?Set QUEUEFORGE_BENCH_PROJECT to a disposable project}"
export COMPOSE_PROJECT_NAME="$QUEUEFORGE_BENCH_PROJECT"
logdir=$(mktemp -d)
echo "Writing run reports to $logdir"
for workers in ${WORKERS:-1 5 10}; do
  docker compose up --wait -d --scale worker="$workers" --scale scheduler=2
  for mode in ${MODES:-normal priority delayed retry crash}; do
    log="$logdir/$workers-$mode.log"
    start=$(date +%s)
    docker run --rm -i --network "${COMPOSE_PROJECT_NAME}_default" -e NO_PROXY=api \
      -e BASE_URL=http://api:4000/api/v1 -e JOBS="${JOBS:-1000}" -e MODE="$mode" \
      -e VUS="${VUS:-10}" grafana/k6:1.5.0 run --quiet - < tests/performance/jobs.js > "$log" 2>&1 &
    run=$!
    if [[ $mode = crash ]]; then
      sleep 6
      victim=$(docker compose ps -q worker | sed -n '1p')
      docker kill "$victim"
      docker start "$victim"
    fi
    wait "$run" || { cat "$log"; exit 1; }
    cat "$log"
    project=$(sed -nE 's/.*Project ([0-9a-f-]{36}).*/\1/p' "$log" | head -1)
    [[ $project =~ ^[0-9a-f-]{36}$ ]]
    until [[ $(docker compose exec -T postgres psql -U forge -Atc "SELECT count(*) FROM \"Job\" WHERE \"projectId\"='$project' AND \"completedAt\" IS NULL") == 0 ]]; do
      if (( $(date +%s) - start > 7200 )); then echo "Drain timed out"; exit 1; fi
      sleep 3
    done
    docker compose exec -T postgres psql -U forge -v project="$project" < tests/performance/report.sql | tee -a "$log"
    docker compose exec -T redis redis-cli info memory | grep '^used_memory:' | tee -a "$log"
  done
done
