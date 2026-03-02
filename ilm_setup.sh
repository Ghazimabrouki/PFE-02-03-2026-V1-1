#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  SOC Platform — Index Lifecycle Management Setup        ║
# ║  Sets up ILM policies for all SOC indices               ║
# ║  Requires: SIEM stack running (Elasticsearch)           ║
# ╚══════════════════════════════════════════════════════════╝

set -euo pipefail

GREEN='\033[0;32m'; YELLOW='\033[0;33m'; RED='\033[0;31m'; NC='\033[0m'
ok()   { echo -e "${GREEN}✓${NC} $1"; }
warn() { echo -e "${YELLOW}⚠${NC} $1"; }
fail() { echo -e "${RED}✗${NC} $1"; exit 1; }

# Detect credentials
ES_URL="${ES_URL:-}"
ES_USER="${ES_USER:-elastic}"
ES_PASS="${ES_PASS:-}"

if [[ -z "$ES_PASS" && -f /etc/filebeat/filebeat.yml ]]; then
  ES_PASS=$(awk '/output\.elasticsearch:/{f=1} f && /password:/{gsub(/"/, "", $2); print $2; exit}' /etc/filebeat/filebeat.yml || true)
  _host=$(awk '/output\.elasticsearch:/{f=1} f && /hosts:/{print; exit}' /etc/filebeat/filebeat.yml | sed -E 's/.*\[?"?//; s/"?\].*//; s/,.*//' | xargs || true)
  [[ -n "$_host" && -z "$ES_URL" ]] && ES_URL="${_host}"
fi

[[ "${ES_URL:-}" != http* ]] && ES_URL="https://${ES_URL:-localhost:9200}"
[[ -z "$ES_PASS" ]] && { read -sp "Elasticsearch password: " ES_PASS; echo; }

echo -e "\n${GREEN}SOC ILM Setup — Elasticsearch: ${ES_URL}${NC}\n"

es() {
  local method="$1"; local path="$2"; local data="${3:-}"
  if [[ -n "$data" ]]; then
    curl -fsS -k -u "${ES_USER}:${ES_PASS}" -X "$method" "${ES_URL}${path}" \
      -H "Content-Type: application/json" -d "$data"
  else
    curl -fsS -k -u "${ES_USER}:${ES_PASS}" -X "$method" "${ES_URL}${path}"
  fi
}

# Policy: 7d retention (Falco, OTel)
create_policy_7d() {
  local name="$1"
  es PUT "/_ilm/policy/${name}" '{
    "policy": {
      "phases": {
        "hot":    { "min_age": "0ms", "actions": { "rollover": { "max_size": "5gb", "max_age": "1d" }, "set_priority": { "priority": 100 } } },
        "warm":   { "min_age": "2d",  "actions": { "shrink": { "number_of_shards": 1 }, "forcemerge": { "max_num_segments": 1 }, "set_priority": { "priority": 50 } } },
        "delete": { "min_age": "7d",  "actions": { "delete": {} } }
      }
    }
  }' > /dev/null
  ok "Policy created: ${name} (7d retention)"
}

# Policy: 30d retention (Wazuh, Filebeat, OTel extended)
create_policy_30d() {
  local name="$1"
  es PUT "/_ilm/policy/${name}" '{
    "policy": {
      "phases": {
        "hot":    { "min_age": "0ms", "actions": { "rollover": { "max_size": "10gb", "max_age": "3d" }, "set_priority": { "priority": 100 } } },
        "warm":   { "min_age": "7d",  "actions": { "shrink": { "number_of_shards": 1 }, "forcemerge": { "max_num_segments": 1 }, "set_priority": { "priority": 50 } } },
        "delete": { "min_age": "30d", "actions": { "delete": {} } }
      }
    }
  }' > /dev/null
  ok "Policy created: ${name} (30d retention)"
}

# Policy: 90d retention (Wazuh compliance)
create_policy_90d() {
  local name="$1"
  es PUT "/_ilm/policy/${name}" '{
    "policy": {
      "phases": {
        "hot":    { "min_age": "0ms", "actions": { "rollover": { "max_size": "10gb", "max_age": "7d" }, "set_priority": { "priority": 100 } } },
        "warm":   { "min_age": "14d", "actions": { "shrink": { "number_of_shards": 1 }, "forcemerge": { "max_num_segments": 1 }, "set_priority": { "priority": 50 } } },
        "cold":   { "min_age": "30d", "actions": { "freeze": {}, "set_priority": { "priority": 0 } } },
        "delete": { "min_age": "90d", "actions": { "delete": {} } }
      }
    }
  }' > /dev/null
  ok "Policy created: ${name} (90d retention)"
}

# Policy: 14d (metrics)
create_policy_14d() {
  local name="$1"
  es PUT "/_ilm/policy/${name}" '{
    "policy": {
      "phases": {
        "hot":    { "min_age": "0ms", "actions": { "rollover": { "max_size": "5gb", "max_age": "3d" }, "set_priority": { "priority": 100 } } },
        "delete": { "min_age": "14d", "actions": { "delete": {} } }
      }
    }
  }' > /dev/null
  ok "Policy created: ${name} (14d retention)"
}

echo "Creating ILM policies..."
create_policy_7d  "soc-falco-ilm"
create_policy_30d "soc-filebeat-ilm"
create_policy_90d "soc-wazuh-ilm"
create_policy_7d  "soc-otel-ilm"
create_policy_14d "soc-metrics-ilm"
create_policy_30d "soc-incidents-ilm"

echo ""
echo "Creating index templates with ILM policies..."

# Falco template
es PUT "/_index_template/soc-falco-template" '{
  "index_patterns": ["falco-events*"],
  "template": {
    "settings": { "index.lifecycle.name": "soc-falco-ilm", "number_of_replicas": 0 }
  },
  "priority": 200
}' > /dev/null
ok "Template: falco-events* → soc-falco-ilm"

# Wazuh template
es PUT "/_index_template/soc-wazuh-template" '{
  "index_patterns": ["wazuh-alerts*"],
  "template": {
    "settings": { "index.lifecycle.name": "soc-wazuh-ilm", "number_of_replicas": 0 }
  },
  "priority": 200
}' > /dev/null
ok "Template: wazuh-alerts* → soc-wazuh-ilm"

# Filebeat/Suricata template
es PUT "/_index_template/soc-filebeat-template" '{
  "index_patterns": ["filebeat*"],
  "template": {
    "settings": { "index.lifecycle.name": "soc-filebeat-ilm", "number_of_replicas": 0 }
  },
  "priority": 200
}' > /dev/null
ok "Template: filebeat* → soc-filebeat-ilm"

# OTel templates
for pattern in "otel-logs" "otel-traces"; do
  es PUT "/_index_template/soc-${pattern//-/_}-template" "{
    \"index_patterns\": [\"${pattern}*\"],
    \"template\": { \"settings\": { \"index.lifecycle.name\": \"soc-otel-ilm\", \"number_of_replicas\": 0 } },
    \"priority\": 200
  }" > /dev/null
  ok "Template: ${pattern}* → soc-otel-ilm"
done

# Metrics templates
for pattern in "metricbeat" "prometheus-metrics"; do
  es PUT "/_index_template/soc-${pattern//-/_}-template" "{
    \"index_patterns\": [\"${pattern}*\"],
    \"template\": { \"settings\": { \"index.lifecycle.name\": \"soc-metrics-ilm\", \"number_of_replicas\": 0 } },
    \"priority\": 200
  }" > /dev/null
  ok "Template: ${pattern}* → soc-metrics-ilm"
done

# SOC custom indices
for pattern in "soc-incidents" "soc-triage"; do
  es PUT "/_index_template/soc-${pattern//-/_}-template" "{
    \"index_patterns\": [\"${pattern}*\"],
    \"template\": { \"settings\": { \"index.lifecycle.name\": \"soc-incidents-ilm\", \"number_of_replicas\": 0 } },
    \"priority\": 200
  }" > /dev/null
  ok "Template: ${pattern}* → soc-incidents-ilm"
done

echo ""
echo "Verifying ILM policies..."
POLICIES=$(es GET "/_ilm/policy?pretty" | python3 -c "import sys,json; d=json.load(sys.stdin); [print(f'  • {k}') for k in d if k.startswith('soc-')]" 2>/dev/null || true)
echo "$POLICIES"

echo -e "\n${GREEN}✅ ILM setup complete!${NC}"
echo ""
echo "Summary:"
echo "  falco-events*       → 7d retention"
echo "  filebeat*           → 30d retention"
echo "  wazuh-alerts*       → 90d retention (compliance)"
echo "  otel-*              → 7d retention"
echo "  metricbeat*         → 14d retention"
echo "  prometheus-metrics* → 14d retention"
echo "  soc-incidents*      → 30d retention"
echo "  soc-triage*         → 30d retention"
echo ""
echo "Run: curl -k -u elastic:PASS '${ES_URL}/_ilm/policy?pretty' to verify"
