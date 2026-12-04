#!/bin/zsh
# Usage: scripts/rp.sh METHOD /v2/path [json-body]
# Calls the RunPod REST API v2 with RUNPOD_API_KEY from .env.local. Never prints the key.
set -e
dir=${0:A:h:h}
key=$(grep '^RUNPOD_API_KEY=' "$dir/.env.local" | tail -1 | cut -d= -f2-)
if [[ -n "$3" ]]; then
  curl -sS -X "$1" -H "Authorization: Bearer $key" -H "Content-Type: application/json" --data "$3" "https://api.runpod.io$2" -w '\nHTTP %{http_code}\n'
else
  curl -sS -X "$1" -H "Authorization: Bearer $key" "https://api.runpod.io$2" -w '\nHTTP %{http_code}\n'
fi
