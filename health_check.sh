#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  SOC Platform — Comprehensive Health Check              ║
# ║  Author: Ghazi Mabrouki                                  ║
# ║  Checks all services, index freshness, disk usage       ║
# ╚══════════════════════════════════════════════════════════╝

set -euo pipefail

# ─── Colors ──────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'
TICK="✓"; CROSS="✗"; WARN="⚠"

OUTPUT_JSON="${OUTPUT_JSON:-/tmp/soc_health.json}"

ok()   { echo -e "  ${GREEN}${TICK}${NC} $1"; }
fail() { echo -e "  ${RED}${CROSS}${NC} $1"; }
warn() { echo -e "  ${YELLOW}${WARN}${NC} $1"; }
info() { echo -e "  ${CYAN}→${NC} $1"; }
section() { echo -e "\n${BOLD}${CYAN}═══ $1 ═══${NC}"; }

# ─── Load config from Filebeat or env ────────────────────────────────────────
ES_URL="${ES_URL:-}"
ES_USER="${ES_USER:-elastic}"
ES_PASS="${ES_PASS:-}"

if [[ -z "$ES_PASS" && -f /etc/filebeat/filebeat.yml ]]; then
  ES_PASS=$(awk '/^[[:space:]]*output\.elasticsearch:/{inout=1} inout && /^[[:space:]]*password:/{gsub(/"/, "", $2); print $2; exit}' /etc/filebeat/filebeat.yml || true)
  _host=$(awk '/^[[:space:]]*output\.elasticsearch:/{inout=1} inout && /^[[:space:]]*hosts:/{print; exit}' /etc/filebeat/filebeat.yml | sed -E 's/.*\[?"?//; s/"?\].*//; s/,.*//' | xargs || true)
  [[ -n "$_host" && -z "$ES_URL" ]] && ES_URL="${_host}"
fi

[[ "${ES_URL}" != http* ]] && ES_URL="https://${ES_URL}"
ES_URL="${ES_URL:-https://localhost:9200}"

# ─── Timestamp ───────────────────────────────────────────────────────────────
TS=$(date '+%Y-%m-%d %H:%M:%S')
echo -e "\n${BOLD}SOC Platform Health Check — ${TS}${NC}"
echo -e "ES: ${ES_URL}\n"

declare -A RESULTS
ISSUES=0

# ─── 1. Systemd Services ─────────────────────────────────────────────────────
section "systemd Services"
SYSD_SERVICES=(elasticsearch kibana filebeat suricata wazuh-manager metricbeat)
for svc in "${SYSD_SERVICES[@]}"; do
  state=$(systemctl is-active "$svc" 2>/dev/null || echo "inactive")
  if [[ "$state" == "active" ]]; then
    ok "$svc"
    RESULTS["svc_${svc}"]="up"
  else
    fail "$svc ($state)"
    RESULTS["svc_${svc}"]="down"
    ((ISSUES++)) || true
  fi
done

# ─── 2. Docker Containers ────────────────────────────────────────────────────
section "Docker Containers"
DOCKER_CONTAINERS=(falco falcosidekick otel-collector soc-prometheus soc-node-exporter soc-promel soc-backend soc-correlator soc-frontend)
if ! command -v docker &>/dev/null; then
  warn "Docker not installed or not in PATH"
else
  for ctr in "${DOCKER_CONTAINERS[@]}"; do
    state=$(docker inspect -f '{{.State.Status}}' "$ctr" 2>/dev/null || echo "missing")
    if [[ "$state" == "running" ]]; then
      ok "$ctr"
      RESULTS["docker_${ctr}"]="up"
    elif [[ "$state" == "missing" ]]; then
      info "$ctr — not deployed"
      RESULTS["docker_${ctr}"]="missing"
    else
      warn "$ctr ($state)"
      RESULTS["docker_${ctr}"]="down"
      ((ISSUES++)) || true
    fi
  done
fi

# ─── 3. Elasticsearch Cluster Health ─────────────────────────────────────────
section "Elasticsearch"
if curl -fsS -k -u "${ES_USER}:${ES_PASS}" "${ES_URL}/_cluster/health" -o /tmp/es_health.json 2>/dev/null; then
  ES_STATUS=$(python3 -c "import json,sys; d=json.load(open('/tmp/es_health.json')); print(d['status'])" 2>/dev/null || echo "unknown")
  NODES=$(python3 -c "import json; d=json.load(open('/tmp/es_health.json')); print(d.get('number_of_nodes',0))" 2>/dev/null || echo "?")
  SHARDS=$(python3 -c "import json; d=json.load(open('/tmp/es_health.json')); print(d.get('active_shards',0))" 2>/dev/null || echo "?")
  UNASSIGNED=$(python3 -c "import json; d=json.load(open('/tmp/es_health.json')); print(d.get('unassigned_shards',0))" 2>/dev/null || echo "0")

  case "$ES_STATUS" in
    green)  ok "Cluster: GREEN — ${NODES} node(s), ${SHARDS} shards" ; RESULTS["es_cluster"]="green" ;;
    yellow) warn "Cluster: YELLOW — ${UNASSIGNED} unassigned shards" ; RESULTS["es_cluster"]="yellow" ; ((ISSUES++)) || true ;;
    red)    fail "Cluster: RED — ${UNASSIGNED} unassigned shards" ; RESULTS["es_cluster"]="red" ; ((ISSUES++)) || true ;;
    *)      warn "Cluster status: $ES_STATUS" ; RESULTS["es_cluster"]="unknown" ;;
  esac
else
  fail "Cannot reach Elasticsearch at ${ES_URL}"
  RESULTS["es_cluster"]="unreachable"
  ((ISSUES++)) || true
fi

# ─── 4. Index Freshness ───────────────────────────────────────────────────────
section "Index Freshness (last document)"

declare -A IDX_MAP=(
  ["Falco"]="falco-events*"
  ["Wazuh"]="wazuh-alerts*"
  ["Suricata/Filebeat"]="filebeat*"
  ["Metricbeat"]="metricbeat*"
  ["OTel Logs"]="otel-logs*"
  ["Prometheus"]="prometheus-metrics*"
  ["SOC Incidents"]="soc-incidents*"
  ["SOC Triage"]="soc-triage*"
)

IDX_JSON="{"
FIRST_IDX=1
for label in "${!IDX_MAP[@]}"; do
  idx="${IDX_MAP[$label]}"
  LAST_TS=$(curl -fsS -k -u "${ES_USER}:${ES_PASS}" \
    -H "Content-Type: application/json" \
    -d '{"size":1,"sort":[{"@timestamp":{"order":"desc"}}],"_source":["@timestamp"]}' \
    "${ES_URL}/${idx}/_search" 2>/dev/null | python3 -c "
import sys,json
try:
  d=json.load(sys.stdin)
  h=d.get('hits',{}).get('hits',[])
  print(h[0]['_source'].get('@timestamp','') if h else '')
except: print('')
" 2>/dev/null || true)

  if [[ -z "$LAST_TS" ]]; then
    info "${label} — no data"
    RESULTS["idx_${label}"]="no-data"
  else
    NOW_EPOCH=$(date +%s)
    LAST_EPOCH=$(date -d "$LAST_TS" +%s 2>/dev/null || echo "$NOW_EPOCH")
    DIFF_MIN=$(( (NOW_EPOCH - LAST_EPOCH) / 60 ))

    if   [[ $DIFF_MIN -lt 10  ]]; then ok "${label} — ${DIFF_MIN}m ago (fresh)" ; RESULTS["idx_${label}"]="fresh"
    elif [[ $DIFF_MIN -lt 60  ]]; then warn "${label} — ${DIFF_MIN}m ago (stale)" ; RESULTS["idx_${label}"]="stale" ; ((ISSUES++)) || true
    else                               fail "${label} — ${DIFF_MIN}m ago (dead)" ; RESULTS["idx_${label}"]="dead" ; ((ISSUES++)) || true
    fi
  fi

  [[ $FIRST_IDX -eq 0 ]] && IDX_JSON+=","
  IDX_JSON+="\"${label}\":\"${RESULTS[idx_${label}]:-no-data}\""
  FIRST_IDX=0
done
IDX_JSON+="}"

# ─── 5. Disk Usage ───────────────────────────────────────────────────────────
section "Disk Usage"
while IFS= read -r line; do
  PCT=$(echo "$line" | awk '{print $5}' | tr -d '%')
  MNT=$(echo "$line" | awk '{print $6}')
  if   [[ $PCT -ge 90 ]]; then fail "$MNT — ${PCT}% used (!)" ; ((ISSUES++)) || true
  elif [[ $PCT -ge 80 ]]; then warn "$MNT — ${PCT}% used"
  else                         ok   "$MNT — ${PCT}% used"
  fi
done < <(df -h --output=source,size,used,avail,pcent,target | grep -v "tmpfs\|udev\|Filesystem" | head -10)

# ─── 6. Network Ports ────────────────────────────────────────────────────────
section "Network Ports"
declare -A PORT_MAP=(
  [9200]="Elasticsearch"
  [5601]="Kibana"
  [1514]="Wazuh TCP"
  [2801]="Falcosidekick"
  [4317]="OTel gRPC"
  [3001]="SOC Backend"
  [5173]="SOC Frontend"
)
for port in "${!PORT_MAP[@]}"; do
  svc="${PORT_MAP[$port]}"
  if ss -lnt "sport = :$port" 2>/dev/null | awk 'NR>1{exit 0}{exit 1}'; then
    info "$svc (:$port) — not listening"
    RESULTS["port_${port}"]="closed"
  else
    ok "$svc (:$port) — listening"
    RESULTS["port_${port}"]="open"
  fi
done

# ─── Summary ─────────────────────────────────────────────────────────────────
section "Summary"
if [[ $ISSUES -eq 0 ]]; then
  echo -e "\n  ${GREEN}${BOLD}✅ All checks passed — SOC Platform healthy!${NC}"
else
  echo -e "\n  ${YELLOW}${BOLD}⚠  ${ISSUES} issue(s) detected — review above${NC}"
fi

# ─── JSON output ─────────────────────────────────────────────────────────────
cat > "$OUTPUT_JSON" <<JSONEOF
{
  "timestamp": "${TS}",
  "issues": ${ISSUES},
  "elasticsearch_url": "${ES_URL}",
  "es_cluster": "${RESULTS[es_cluster]:-unknown}",
  "indices": ${IDX_JSON},
  "services": {
$(for k in "${!RESULTS[@]}"; do [[ "$k" == svc_* ]] && echo "    \"${k#svc_}\": \"${RESULTS[$k]}\","; done | sed '$ s/,$//')
  },
  "containers": {
$(for k in "${!RESULTS[@]}"; do [[ "$k" == docker_* ]] && echo "    \"${k#docker_}\": \"${RESULTS[$k]}\","; done | sed '$ s/,$//')
  }
}
JSONEOF

echo -e "\n  ${CYAN}JSON report saved to: ${OUTPUT_JSON}${NC}\n"
