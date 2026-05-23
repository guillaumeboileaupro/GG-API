#!/usr/bin/env bash
set -euo pipefail

wait_for_tcp() {
  local host="$1"
  local port="$2"
  local label="$3"
  local timeout="${4:-120}"
  local deadline=$((SECONDS + timeout))

  echo "Waiting for ${label} at ${host}:${port}..."
  while (( SECONDS < deadline )); do
    if node -e "const net=require('net'); const s=net.connect(${port}, '${host}'); s.on('connect', ()=>{s.end(); process.exit(0)}); s.on('error', ()=>process.exit(1)); setTimeout(()=>process.exit(1), 1000);" >/dev/null 2>&1; then
      echo "${label} is reachable."
      return 0
    fi
    sleep 2
  done

  echo "Timed out waiting for ${label} at ${host}:${port}"
  return 1
}

wait_for_tcp "${MONGO_HOST:-mongo}" "${MONGO_PORT:-27017}" "MongoDB" "${WAIT_FOR_MONGO_TIMEOUT_SEC:-120}"
wait_for_tcp "${REDIS_HOST:-redis}" "${REDIS_PORT:-6379}" "Redis" "${WAIT_FOR_REDIS_TIMEOUT_SEC:-120}"

exec node dist/main.js
