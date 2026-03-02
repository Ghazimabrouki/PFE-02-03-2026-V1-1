const router = require('express').Router();
const { execSync } = require('child_process');

// GET /api/health — full SOC stack health check
router.get('/', async (req, res) => {
    const { esClient } = req.app.locals;

    const services = [];

    // --- systemd services ---
    const sysdServices = [
        'elasticsearch', 'kibana', 'filebeat',
        'suricata', 'wazuh-manager', 'metricbeat',
    ];
    for (const svc of sysdServices) {
        try {
            const out = execSync(`systemctl is-active ${svc} 2>/dev/null || echo inactive`, { timeout: 3000 }).toString().trim();
            services.push({ name: svc, type: 'systemd', status: out === 'active' ? 'up' : 'down', detail: out });
        } catch {
            services.push({ name: svc, type: 'systemd', status: 'unknown', detail: 'error' });
        }
    }

    // --- Docker containers ---
    const dockerContainers = [
        'falco', 'falcosidekick', 'otel-collector',
        'soc-prometheus', 'soc-node-exporter', 'soc-promel',
        'soc-backend', 'soc-correlator', 'soc-ai-bridge',
    ];
    for (const ctr of dockerContainers) {
        try {
            const out = execSync(`docker inspect -f '{{.State.Status}}' ${ctr} 2>/dev/null || echo missing`, { timeout: 3000 }).toString().trim();
            services.push({ name: ctr, type: 'docker', status: out === 'running' ? 'up' : 'down', detail: out });
        } catch {
            services.push({ name: ctr, type: 'docker', status: 'unknown', detail: 'error' });
        }
    }

    // --- Elasticsearch cluster health ---
    let esHealth = { status: 'unknown', cluster: null };
    try {
        const { data } = await esClient.get('/_cluster/health');
        esHealth = {
            status: data.status === 'green' ? 'up' : data.status === 'yellow' ? 'warn' : 'down',
            cluster: data,
        };
    } catch (err) {
        esHealth = { status: 'down', error: err.message };
    }

    // --- Index freshness check ---
    const indexChecks = [
        { name: 'falco-events*', label: 'Falco' },
        { name: 'wazuh-alerts*', label: 'Wazuh' },
        { name: 'filebeat*', label: 'Suricata/Filebeat' },
        { name: 'metricbeat*', label: 'Metricbeat' },
        { name: 'otel-logs*', label: 'OTel Logs' },
        { name: 'prometheus-metrics*', label: 'Prometheus' },
        { name: 'soc-incidents*', label: 'SOC Incidents' },
    ];

    const indexHealth = [];
    for (const { name, label } of indexChecks) {
        try {
            const { data } = await esClient.post(`/${name}/_search`, {
                size: 1,
                sort: [{ '@timestamp': { order: 'desc' } }],
                _source: ['@timestamp'],
            });
            const lastDoc = data.hits?.hits?.[0]?._source?.['@timestamp'];
            const staleMs = lastDoc ? Date.now() - new Date(lastDoc).getTime() : null;
            const staleMin = staleMs !== null ? Math.round(staleMs / 60000) : null;
            indexHealth.push({
                label,
                index: name,
                lastDoc: lastDoc || null,
                staleMin,
                status: staleMin === null ? 'no-data' : staleMin < 10 ? 'fresh' : staleMin < 60 ? 'stale' : 'dead',
                docCount: data.hits?.total?.value || 0,
            });
        } catch {
            indexHealth.push({ label, index: name, lastDoc: null, staleMin: null, status: 'no-data', docCount: 0 });
        }
    }

    // --- ES indices stats ---
    let indicesStats = [];
    try {
        const { data } = await esClient.get('/_cat/indices?format=json&s=index');
        indicesStats = (data || []).map((i) => ({
            index: i.index,
            docsCount: parseInt(i['docs.count'] || 0),
            size: i['store.size'],
            status: i.status,
        }));
    } catch { }

    res.json({
        ts: new Date().toISOString(),
        services,
        elasticsearch: esHealth,
        indices: indexHealth,
        indicesStats,
    });
});

module.exports = router;
