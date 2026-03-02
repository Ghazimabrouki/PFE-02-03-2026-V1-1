const router = require('express').Router();

// GET /api/alerts — unified alert feed from all sources
// Query params: from, size, severity, source, q (search), hours
router.get('/', async (req, res) => {
    const { esClient } = req.app.locals;
    const {
        from = 0,
        size = 50,
        severity,
        source,
        q,
        hours = 24,
    } = req.query;

    try {
        const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();

        // Build multi-index query
        const indices = [];
        if (!source || source === 'falco') indices.push('falco-events*');
        if (!source || source === 'wazuh') indices.push('wazuh-alerts*');
        if (!source || source === 'suricata') indices.push('filebeat*');

        if (indices.length === 0) indices.push('falco-events*', 'wazuh-alerts*', 'filebeat*');

        const must = [
            { range: { '@timestamp': { gte: since } } },
        ];

        if (severity) {
            must.push({
                bool: {
                    should: [
                        { match: { 'rule.level': severity } },
                        { match: { 'priority': severity } },
                        { match: { 'alert.severity': severity } },
                    ],
                },
            });
        }

        if (q) {
            must.push({
                multi_match: {
                    query: q,
                    fields: ['rule.description', 'output', 'message', 'alert.category', 'rule.name'],
                },
            });
        }

        // Filter to only suricata events if source=suricata
        if (source === 'suricata') {
            must.push({ term: { 'event.dataset': 'suricata.eve' } });
        }

        const body = {
            from: parseInt(from),
            size: parseInt(size),
            sort: [{ '@timestamp': { order: 'desc' } }],
            query: { bool: { must } },
            _source: true,
        };

        const { data } = await esClient.post(`/${indices.join(',')}/_search`, body);

        const hits = (data.hits?.hits || []).map((h) => normalizeAlert(h));
        res.json({
            total: data.hits?.total?.value || 0,
            alerts: hits,
        });
    } catch (err) {
        if (err.response?.status === 404) {
            return res.json({ total: 0, alerts: [] });
        }
        console.error('[alerts]', err.message);
        res.status(500).json({ error: err.message, total: 0, alerts: [] });
    }
});

// GET /api/alerts/summary — count by source for today
router.get('/summary', async (req, res) => {
    const { esClient } = req.app.locals;
    try {
        const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const query = { range: { '@timestamp': { gte: since } } };

        const [falco, wazuh, suricata] = await Promise.allSettled([
            esClient.post('/falco-events*/_count', { query }),
            esClient.post('/wazuh-alerts*/_count', { query }),
            esClient.post('/filebeat*/_count', {
                query: { bool: { must: [query, { term: { 'event.dataset': 'suricata.eve' } }] } },
            }),
        ]);

        res.json({
            falco: falco.status === 'fulfilled' ? falco.value.data.count : 0,
            wazuh: wazuh.status === 'fulfilled' ? wazuh.value.data.count : 0,
            suricata: suricata.status === 'fulfilled' ? suricata.value.data.count : 0,
        });
    } catch (err) {
        res.json({ falco: 0, wazuh: 0, suricata: 0 });
    }
});

// GET /api/alerts/timeline — hourly count for last 24h
router.get('/timeline', async (req, res) => {
    const { esClient } = req.app.locals;
    try {
        const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const body = {
            size: 0,
            query: { range: { '@timestamp': { gte: since } } },
            aggs: {
                by_hour: {
                    date_histogram: {
                        field: '@timestamp',
                        calendar_interval: 'hour',
                        min_doc_count: 0,
                    },
                },
            },
        };

        const { data } = await esClient.post(
            '/falco-events*,wazuh-alerts*,filebeat*/_search',
            body
        );

        const buckets = data.aggregations?.by_hour?.buckets || [];
        res.json(buckets.map((b) => ({ time: b.key_as_string, count: b.doc_count })));
    } catch (err) {
        res.json([]);
    }
});

// Normalize different alert schemas to a unified format
function normalizeAlert(hit) {
    const src = hit._source;
    const index = hit._index || '';

    let source = 'unknown';
    let severity = 'low';
    let title = 'Alert';
    let host = src.host?.name || src.agent?.hostname || src.host?.hostname || 'unknown';
    let srcIp = src.source?.ip || src?.src_ip || src?.network?.src_ip || null;
    let raw = src;

    if (index.includes('falco')) {
        source = 'falco';
        title = src.rule || src.output_fields?.['falco.rule'] || 'Falco Event';
        const p = (src.priority || '').toLowerCase();
        severity = p === 'critical' ? 'critical' : p === 'error' || p === 'warning' ? 'high' : p === 'notice' ? 'medium' : 'low';
    } else if (index.includes('wazuh')) {
        source = 'wazuh';
        title = src.rule?.description || 'Wazuh Alert';
        const level = parseInt(src.rule?.level || 0);
        severity = level >= 12 ? 'critical' : level >= 7 ? 'high' : level >= 4 ? 'medium' : 'low';
        host = src.agent?.name || host;
    } else if (index.includes('filebeat')) {
        source = 'suricata';
        title = src.suricata?.eve?.alert?.signature || src.message || 'Suricata Event';
        const sev = parseInt(src.suricata?.eve?.alert?.severity || 3);
        severity = sev === 1 ? 'critical' : sev === 2 ? 'high' : sev === 3 ? 'medium' : 'low';
        srcIp = src.suricata?.eve?.src_ip || srcIp;
    }

    return {
        id: hit._id,
        index: hit._index,
        source,
        severity,
        title,
        host,
        srcIp,
        timestamp: src['@timestamp'] || src.timestamp,
        raw,
    };
}

module.exports = router;
