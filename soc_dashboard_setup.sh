#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  SOC Dashboard & AI Platform — Automated Setup          ║
# ║  Author: Ghazi Mabrouki                                  ║
# ║                                                          ║
# ║  Deploys:                                                ║
# ║    • SOC Web Dashboard (React + Express API)             ║
# ║    • Alert Correlation Engine (Python)                   ║
# ║    • AI Triage via Ollama/DeepSeek                       ║
# ║    • Index Lifecycle Management policies                 ║
# ║                                                          ║
# ║  Requires: SIEM stack (Elasticsearch + Filebeat)         ║
# ╚══════════════════════════════════════════════════════════╝

set -euo pipefail

# ─── Colors ──────────────────────────────────────────────────────────────────
GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[0;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

log_info()    { echo -e "${CYAN}[SOC Dashboard]${NC} $1"; }
log_success() { echo -e "${GREEN}[SOC Dashboard] ✓${NC} $1"; }
log_warn()    { echo -e "${YELLOW}[SOC Dashboard] ⚠${NC} $1"; }
log_error()   { echo -e "${RED}[SOC Dashboard] ✗${NC} $1"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env.soc"

# ─── 1. Pre-flight checks ───────────────────────────────────────────────────
preflight() {
    log_info "Running pre-flight checks..."

    # Docker required
    if ! command -v docker &>/dev/null; then
        log_error "Docker is not installed. Please install Docker first."
        exit 1
    fi
    log_success "Docker available"

    # Docker compose (v2) check
    if docker compose version &>/dev/null; then
        COMPOSE_CMD="docker compose"
    elif command -v docker-compose &>/dev/null; then
        COMPOSE_CMD="docker-compose"
    else
        log_error "Docker Compose is not installed."
        exit 1
    fi
    log_success "Docker Compose available (${COMPOSE_CMD})"

    # Ensure SIEM is set up (Elasticsearch must be reachable)
    if [[ ! -f /etc/filebeat/filebeat.yml ]]; then
        log_warn "/etc/filebeat/filebeat.yml not found — SIEM may not be installed."
        log_warn "The dashboard will still deploy, but API queries will fail until ES is available."
    fi
}

# ─── 2. Auto-detect Elasticsearch credentials ────────────────────────────────
detect_credentials() {
    log_info "Auto-detecting Elasticsearch credentials..."

    ES_URL="${ES_URL:-}"
    ES_USER="${ES_USER:-elastic}"
    ES_PASS="${ES_PASS:-}"

    # Try to extract from Filebeat config (same pattern as falco_setup.sh, prometheus_setup.sh)
    if [[ -f /etc/filebeat/filebeat.yml ]]; then
        if [[ -z "$ES_PASS" ]]; then
            ES_PASS=$(awk '/^[[:space:]]*output\.elasticsearch:/{inout=1}
                          inout && /^[[:space:]]*password:/{gsub(/"/, "", $2); print $2; exit}' \
                          /etc/filebeat/filebeat.yml 2>/dev/null || true)
        fi
        if [[ -z "$ES_URL" ]]; then
            _host=$(awk '/^[[:space:]]*output\.elasticsearch:/{inout=1}
                        inout && /^[[:space:]]*hosts:/{print; exit}' \
                        /etc/filebeat/filebeat.yml 2>/dev/null \
                | sed -E 's/.*\[?"?//; s/"?\].*//; s/,.*//' | xargs 2>/dev/null || true)
            [[ -n "$_host" ]] && ES_URL="https://${_host}"
        fi
    fi

    # Fallback defaults
    ES_URL="${ES_URL:-https://localhost:9200}"
    [[ "${ES_URL}" != http* ]] && ES_URL="https://${ES_URL}"

    if [[ -z "$ES_PASS" ]]; then
        log_warn "Could not auto-detect ES password."
        read -sp "Enter the Elasticsearch password for user '${ES_USER}': " ES_PASS
        echo
    fi

    log_success "ES URL:  ${ES_URL}"
    log_success "ES User: ${ES_USER}"
    log_success "ES Pass: ****${ES_PASS: -4}"
}

# ─── 3. Generate .env.soc file ───────────────────────────────────────────────
generate_env() {
    log_info "Generating ${ENV_FILE}..."

    cat > "${ENV_FILE}" <<EOF
# SOC Platform — Auto-generated environment
# Generated at: $(date '+%Y-%m-%d %H:%M:%S')

# Elasticsearch
ES_URL=${ES_URL}
ES_USERNAME=${ES_USER}
ES_PASSWORD=${ES_PASS}

# Kibana
KIBANA_URL=https://localhost:5601

# Ollama / DeepSeek AI
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=deepseek-r1:14b

# Backend
PORT=3001
EOF

    chmod 600 "${ENV_FILE}"
    log_success ".env.soc generated (permissions: 600)"
}

# ─── 4. Build & deploy Docker services ──────────────────────────────────────
deploy_services() {
    log_info "Building and deploying SOC services..."
    log_info "This will build 3 containers: soc-backend, soc-frontend, soc-correlator"

    cd "${SCRIPT_DIR}"

    # Build images
    ${COMPOSE_CMD} -f docker-compose.yml --profile soc build --no-cache 2>&1 | tail -5
    log_success "Docker images built"

    # Start services
    ${COMPOSE_CMD} -f docker-compose.yml --profile soc up -d 2>&1
    log_success "SOC containers started"

    # Wait for backend to be healthy
    log_info "Waiting for SOC backend to become healthy..."
    for i in $(seq 1 30); do
        if curl -sf -m 2 http://localhost:3001/ready &>/dev/null; then
            log_success "SOC Backend is healthy (attempt ${i}/30)"
            break
        fi
        if [[ $i -eq 30 ]]; then
            log_warn "Backend not ready after 60s — it may need more time. Check: docker logs soc-backend"
        fi
        sleep 2
    done
}

# ─── 5. Setup ILM policies ──────────────────────────────────────────────────
setup_ilm() {
    log_info "Setting up Index Lifecycle Management policies..."

    # Test ES connectivity first
    if curl -sfk -m 5 -u "${ES_USER}:${ES_PASS}" "${ES_URL}/_cluster/health" &>/dev/null; then
        # Export for ilm_setup.sh
        export ES_URL ES_USER ES_PASS
        chmod +x "${SCRIPT_DIR}/ilm_setup.sh"
        bash "${SCRIPT_DIR}/ilm_setup.sh" 2>&1 || {
            log_warn "ILM setup had errors — policies may not be fully configured."
            log_warn "You can re-run: sudo bash ilm_setup.sh"
        }
        log_success "ILM policies configured"
    else
        log_warn "Elasticsearch not reachable — skipping ILM setup."
        log_warn "Run 'sudo bash ilm_setup.sh' after Elasticsearch is available."
    fi
}

# ─── 6. Install cron for health checks ──────────────────────────────────────
install_health_cron() {
    log_info "Installing health check cron job (every 5 minutes)..."

    local CRON_CMD="*/5 * * * * ES_USER=${ES_USER} ES_PASS=${ES_PASS} ES_URL=${ES_URL} bash ${SCRIPT_DIR}/health_check.sh > /dev/null 2>&1"
    local CRON_MARKER="# SOC-HEALTH-CHECK"

    # Remove existing SOC health cron if present
    crontab -l 2>/dev/null | grep -v "${CRON_MARKER}" | crontab - 2>/dev/null || true

    # Add new cron
    (crontab -l 2>/dev/null; echo "${CRON_CMD} ${CRON_MARKER}") | crontab -
    log_success "Health check cron installed (every 5 minutes)"
    log_info "JSON reports at: /tmp/soc_health.json"
}

# ─── 7. Display summary ─────────────────────────────────────────────────────
display_summary() {
    local HOST_IP
    HOST_IP=$(hostname -I 2>/dev/null | cut -d' ' -f1 || echo "localhost")

    echo ""
    echo -e "${BOLD}${GREEN}╔══════════════════════════════════════════════════════════╗${NC}"
    echo -e "${BOLD}${GREEN}║          SOC Dashboard & AI Platform — READY            ║${NC}"
    echo -e "${BOLD}${GREEN}╚══════════════════════════════════════════════════════════╝${NC}"
    echo ""
    echo -e "  ${CYAN}SOC Dashboard:${NC}     http://${HOST_IP}:5050"
    echo -e "  ${CYAN}Backend API:${NC}       http://${HOST_IP}:3001"
    echo -e "  ${CYAN}Kibana:${NC}            https://${HOST_IP}:5601"
    echo -e "  ${CYAN}Open-WebUI (AI):${NC}   http://${HOST_IP}:3000"
    echo ""
    echo -e "  ${YELLOW}Dashboard Pages:${NC}"
    echo "    • Overview   — KPI stat cards, alert timeline, source breakdown"
    echo "    • Alerts     — Unified alert table (Falco + Wazuh + Suricata)"
    echo "    • Incidents  — AI-correlated multi-source threats"
    echo "    • Metrics    — CPU/Memory gauges + historical charts"
    echo "    • AI Triage  — DeepSeek-R1 powered alert classification"
    echo "    • Health     — Live service & index status"
    echo ""
    echo -e "  ${YELLOW}Containers running:${NC}"
    echo "    docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' | grep soc"
    echo ""
    echo -e "  ${YELLOW}Health check:${NC}"
    echo "    sudo bash ${SCRIPT_DIR}/health_check.sh"
    echo ""
    echo -e "  ${YELLOW}Logs:${NC}"
    echo "    docker logs -f soc-backend"
    echo "    docker logs -f soc-correlator"
    echo ""
}

# ─── Main ────────────────────────────────────────────────────────────────────
main() {
    echo ""
    echo -e "${BOLD}${CYAN}SOC Dashboard & AI Platform — Automated Setup${NC}"
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""

    preflight
    detect_credentials
    generate_env
    deploy_services
    setup_ilm
    install_health_cron
    display_summary

    log_success "Setup complete!"
}

main "$@"
