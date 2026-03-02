const router = require('express').Router();

// GET /api/stats — dashboard KPIs
router.get('/', async (req, res) => {
    const { esClient } = req.app.locals;
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const query = { range: { '@timestamp': { gte: since } } };

    const safeCount = async (index, body) => {
        try {
            const { data } = await esClient.post(`/${index}/_count`, body);
            return data.count || 0;
        } catch { return 0; }
    };

    const [falco, wazuh, suricata, incidents, triaged, criticalFalco, criticalWazuh] = await Promise.all([
        safeCount('falco-events*', { query }),
        safeCount('wazuh-alerts*', { query }),
        safeCount('filebeat*', { query: { bool: { must: [query, { term: { 'event.dataset': 'suricata.eve' } }] } } }),
        safeCount('soc-incidents*', { query: { bool: { must: [query, { term: { status: 'open' } }] } } }),
        safeCount('soc-triage*', { query }),
        safeCount('falco-events*', {
            query: { bool: { must: [query, { terms: { priority: ['Critical', 'Error'] } }] } },
        }),
        safeCount('wazuh-alerts*', {
            query: { bool: { must: [query, { range: { 'rule.level': { gte: 12 } } }] } },
        }),
    ]);

    const totalAlerts = falco + wazuh + suricata;
    const criticalAlerts = criticalFalco + criticalWazuh;

    res.json({
        totalAlerts,
        criticalAlerts,
        falco,
        wazuh,
        suricata,
        openIncidents: incidents,
        triaged,
        updatedAt: new Date().toISOString(),
    });
});

module.exports = router;
