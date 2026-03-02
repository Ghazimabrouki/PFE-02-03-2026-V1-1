#!/usr/bin/env python3
"""
SOC Alert Correlation Engine
Polls Elasticsearch indices every 30s and applies correlation rules
to detect multi-source incidents, writing them to soc-incidents-* index.

Rules:
  1. Multi-source: same src_ip seen in Suricata + Falco/Wazuh within 5 min → HIGH
  2. Alert burst: >10 alerts of same rule_name within 2 min → MEDIUM
  3. Privilege escalation chain: Falco priv-esc + Wazuh FIM on same host → CRITICAL
"""

import os
import json
import time
import hashlib
import logging
import requests
from datetime import datetime, timezone, timedelta
from urllib3.exceptions import InsecureRequestWarning
requests.packages.urllib3.disable_warnings(InsecureRequestWarning)

# ─── Config ──────────────────────────────────────────────────────────────────
ES_URL      = os.getenv("ES_URL", "https://localhost:9200")
ES_USER     = os.getenv("ES_USERNAME", "elastic")
ES_PASS     = os.getenv("ES_PASSWORD", "changeme")
POLL_SECS   = int(os.getenv("POLL_SECONDS", "30"))
LOG_LEVEL   = os.getenv("LOG_LEVEL", "INFO")
WINDOW_MIN  = int(os.getenv("CORRELATION_WINDOW_MIN", "5"))
BURST_THRESH = int(os.getenv("BURST_THRESHOLD", "10"))
BURST_MIN   = int(os.getenv("BURST_WINDOW_MIN", "2"))

logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s [%(levelname)s] %(message)s",
)
log = logging.getLogger("soc-correlator")

# ─── ES helpers ──────────────────────────────────────────────────────────────
SESSION = requests.Session()
SESSION.auth = (ES_USER, ES_PASS)
SESSION.verify = False
SESSION.headers.update({"Content-Type": "application/json"})


def es_search(index: str, body: dict) -> dict:
    r = SESSION.post(f"{ES_URL}/{index}/_search", json=body, timeout=15)
    r.raise_for_status()
    return r.json()


def es_index(index: str, doc: dict) -> None:
    r = SESSION.post(f"{ES_URL}/{index}/_doc", json=doc, timeout=10)
    if r.status_code not in (200, 201):
        log.warning("ES write error %s: %s", r.status_code, r.text[:200])


def incident_exists(fingerprint: str) -> bool:
    try:
        r = SESSION.post(
            f"{ES_URL}/soc-incidents/_search",
            json={"query": {"term": {"fingerprint": fingerprint}}, "size": 1},
            timeout=10,
        )
        return r.json().get("hits", {}).get("total", {}).get("value", 0) > 0
    except Exception:
        return False


def save_incident(incident: dict) -> None:
    fp = incident["fingerprint"]
    if incident_exists(fp):
        log.debug("Incident %s already exists, skipping", fp[:12])
        return
    es_index("soc-incidents", incident)
    log.info("🚨 NEW INCIDENT [%s] %s", incident["severity"].upper(), incident["title"])


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def since_iso(minutes: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()


def fingerprint(*parts) -> str:
    h = hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()
    return h[:32]


def score(severity: str) -> int:
    return {"critical": 95, "high": 75, "medium": 50, "low": 25}.get(severity, 30)


# ─── Rule 1: Multi-source same IP ────────────────────────────────────────────
def rule_multisource_ip():
    since = since_iso(WINDOW_MIN)

    # Get Suricata src_ips
    try:
        suri = es_search("filebeat*", {
            "size": 0,
            "query": {"bool": {"must": [
                {"range": {"@timestamp": {"gte": since}}},
                {"term": {"event.dataset": "suricata.eve"}},
                {"exists": {"field": "suricata.eve.src_ip"}},
            ]}},
            "aggs": {"ips": {"terms": {"field": "suricata.eve.src_ip", "size": 50}}},
        })
        suricata_ips = {b["key"] for b in suri.get("aggregations", {}).get("ips", {}).get("buckets", [])}
    except Exception as e:
        log.warning("Rule1 suricata query failed: %s", e)
        return

    if not suricata_ips:
        return

    # Check if any of those IPs appear in Falco or Wazuh
    for ip in suricata_ips:
        try:
            cross = es_search("falco-events*,wazuh-alerts*", {
                "size": 10,
                "query": {"bool": {"must": [
                    {"range": {"@timestamp": {"gte": since}}},
                    {"multi_match": {"query": ip, "fields": ["source.ip", "src_ip", "network.src_ip", "data.srcip"]}},
                ]}},
            })
            hits = cross.get("hits", {}).get("hits", [])
            if hits:
                fp = fingerprint("multisource-ip", ip, since_iso(WINDOW_MIN * 2))
                save_incident({
                    "@timestamp": now_iso(),
                    "fingerprint": fp,
                    "title": f"Multi-source threat: {ip} seen across Suricata + endpoint tools",
                    "description": f"Source IP {ip} was detected by Suricata (network) AND by Falco/Wazuh (host/runtime) within {WINDOW_MIN} minutes — strong indicator of active attack.",
                    "rule_name": "multi_source_ip",
                    "severity": "high",
                    "score": 78,
                    "status": "open",
                    "sources": ["suricata", *list({h["_index"].split("-")[0] for h in hits})],
                    "source_ips": [ip],
                    "affected_hosts": list({h["_source"].get("host", {}).get("name", "unknown") for h in hits}),
                    "alert_count": len(hits) + 1,
                    "correlated_alerts": [{"id": h["_id"], "source": h["_index"], "title": h["_source"].get("rule", {}).get("description", h["_source"].get("rule", "—"))} for h in hits[:5]],
                })
        except Exception as e:
            log.debug("Rule1 cross-check for %s failed: %s", ip, e)


# ─── Rule 2: Alert burst ─────────────────────────────────────────────────────
def rule_alert_burst():
    since = since_iso(BURST_MIN)
    try:
        res = es_search("falco-events*,wazuh-alerts*", {
            "size": 0,
            "query": {"range": {"@timestamp": {"gte": since}}},
            "aggs": {
                "by_rule": {
                    "terms": {
                        "script": {
                            "source": "def r = doc.containsKey('rule') && doc['rule'].size() > 0 ? doc['rule'].value : (doc.containsKey('rule.description') && doc['rule.description'].size() > 0 ? doc['rule.description'].value : 'unknown'); return r;",
                            "lang": "painless",
                        },
                        "size": 20,
                        "min_doc_count": BURST_THRESH,
                    },
                }
            },
        })
        buckets = res.get("aggregations", {}).get("by_rule", {}).get("buckets", [])
        for b in buckets:
            rule_name = b["key"]
            count = b["doc_count"]
            if rule_name in ("unknown", ""):
                continue
            fp = fingerprint("burst", rule_name, since_iso(BURST_MIN * 2))
            save_incident({
                "@timestamp": now_iso(),
                "fingerprint": fp,
                "title": f"Alert burst: '{rule_name}' — {count} events in {BURST_MIN}m",
                "description": f"Rule '{rule_name}' fired {count} times in the last {BURST_MIN} minutes (threshold: {BURST_THRESH}). May indicate brute-force, scanning, or automated attack.",
                "rule_name": "alert_burst",
                "severity": "medium",
                "score": min(95, 40 + count * 2),
                "status": "open",
                "sources": ["falco", "wazuh"],
                "source_ips": [],
                "affected_hosts": [],
                "alert_count": count,
                "correlated_alerts": [],
            })
    except Exception as e:
        log.warning("Rule2 burst query failed: %s", e)


# ─── Rule 3: Privilege escalation chain ──────────────────────────────────────
PRIV_ESC_RULES = [
    "Sudo Potential Privilege Escalation", "Change thread namespace",
    "Launch Privileged Container", "Detect release_agent Container Escape",
    "Read sensitive file untrusted", "Container Escape Attempt", "Exfiltration",
    "Terminal shell in container",
]

def rule_priv_esc_chain():
    since = since_iso(WINDOW_MIN)
    try:
        falco_hits = es_search("falco-events*", {
            "size": 20,
            "query": {"bool": {"must": [
                {"range": {"@timestamp": {"gte": since}}},
                {"terms": {"rule": PRIV_ESC_RULES}},
            ]}},
            "_source": ["rule", "output", "hostname", "@timestamp", "container.name"],
        })
        hits = falco_hits.get("hits", {}).get("hits", [])
        if not hits:
            return

        for hit in hits:
            host = hit["_source"].get("hostname") or hit["_source"].get("container", {}).get("name", "unknown")
            rule_fired = hit["_source"].get("rule", "unknown")

            # Check Wazuh for FIM/syscheck activity on same host
            wazuh_check = es_search("wazuh-alerts*", {
                "size": 5,
                "query": {"bool": {"must": [
                    {"range": {"@timestamp": {"gte": since}}},
                    {"term": {"agent.name": host}},
                    {"range": {"rule.level": {"gte": 7}}},
                ]}},
            })
            wazuh_hits = wazuh_check.get("hits", {}).get("hits", [])
            if wazuh_hits:
                fp = fingerprint("privesc-chain", host, rule_fired, since_iso(WINDOW_MIN * 2))
                save_incident({
                    "@timestamp": now_iso(),
                    "fingerprint": fp,
                    "title": f"Privilege escalation chain on {host}",
                    "description": f"Falco detected '{rule_fired}' on host '{host}' while Wazuh simultaneously raised level ≥7 alerts — high-confidence attack chain.",
                    "rule_name": "priv_esc_chain",
                    "severity": "critical",
                    "score": 95,
                    "status": "open",
                    "sources": ["falco", "wazuh"],
                    "source_ips": [],
                    "affected_hosts": [host],
                    "alert_count": 1 + len(wazuh_hits),
                    "correlated_alerts": [
                        {"id": hit["_id"], "source": "falco", "title": rule_fired},
                        *[{"id": w["_id"], "source": "wazuh", "title": w["_source"].get("rule", {}).get("description", "—")} for w in wazuh_hits[:4]],
                    ],
                })
    except Exception as e:
        log.warning("Rule3 priv-esc query failed: %s", e)


# ─── Main loop ────────────────────────────────────────────────────────────────
def wait_for_es():
    log.info("Waiting for Elasticsearch at %s ...", ES_URL)
    for _ in range(60):
        try:
            r = SESSION.get(f"{ES_URL}/_cluster/health", timeout=5)
            if r.status_code == 200:
                log.info("Elasticsearch ready.")
                return
        except Exception:
            pass
        time.sleep(5)
    raise RuntimeError("Elasticsearch not reachable after 5 minutes")


def main():
    log.info("SOC Correlator starting — polling every %ds", POLL_SECS)
    wait_for_es()

    # Ensure soc-incidents index mapping
    try:
        SESSION.put(f"{ES_URL}/soc-incidents", json={
            "mappings": {"properties": {
                "@timestamp": {"type": "date"},
                "fingerprint": {"type": "keyword"},
                "severity":    {"type": "keyword"},
                "score":       {"type": "float"},
                "status":      {"type": "keyword"},
                "rule_name":   {"type": "keyword"},
                "sources":     {"type": "keyword"},
                "source_ips":  {"type": "ip", "ignore_malformed": True},
                "affected_hosts": {"type": "keyword"},
                "alert_count": {"type": "integer"},
            }},
        }, timeout=10)
        log.info("soc-incidents index ready.")
    except Exception as e:
        log.debug("Index create note: %s", e)

    cycle = 0
    while True:
        cycle += 1
        log.info("─── Correlation cycle #%d ───", cycle)
        try:
            rule_multisource_ip()
            rule_alert_burst()
            rule_priv_esc_chain()
        except Exception as e:
            log.error("Cycle error: %s", e)
        time.sleep(POLL_SECS)


if __name__ == "__main__":
    main()
