const router = require('express').Router();

// GET /api/metrics — host metrics from metricbeat-* indices
router.get('/', async (req, res) => {
    const { esClient } = req.app.locals;
    const { minutes = 60 } = req.query;
    const since = new Date(Date.now() - minutes * 60 * 1000).toISOString();

    try {
        const body = {
            size: 0,
            query: {
                bool: {
                    must: [
                        { range: { '@timestamp': { gte: since } } },
                        { term: { 'event.module': 'system' } },
                    ],
                },
            },
            aggs: {
                over_time: {
                    date_histogram: {
                        field: '@timestamp',
                        fixed_interval: '1m',
                        min_doc_count: 0,
                    },
                    aggs: {
                        avg_cpu: { avg: { field: 'system.cpu.total.pct' } },
                        avg_mem: { avg: { field: 'system.memory.actual.used.pct' } },
                        avg_net_in: { avg: { field: 'system.network.in.bytes' } },
                        avg_net_out: { avg: { field: 'system.network.out.bytes' } },
                    },
                },
            },
        };

        const { data } = await esClient.post('/metricbeat*/_search', body);
        const buckets = data.aggregations?.over_time?.buckets || [];

        res.json({
            timeline: buckets.map((b) => ({
                time: b.key_as_string,
                cpu: b.avg_cpu?.value !== null ? +(b.avg_cpu.value * 100).toFixed(1) : null,
                memory: b.avg_mem?.value !== null ? +(b.avg_mem.value * 100).toFixed(1) : null,
                netIn: b.avg_net_in?.value || 0,
                netOut: b.avg_net_out?.value || 0,
            })),
        });
    } catch (err) {
        res.json({ timeline: [] });
    }
});

// GET /api/metrics/snapshot — latest single snapshot of host metrics
router.get('/snapshot', async (req, res) => {
    const { esClient } = req.app.locals;
    try {
        const queries = [
            { metric: 'cpu', field: 'system.cpu.total.pct', must: [{ term: { 'metricset.name': 'cpu' } }] },
            { metric: 'memory', field: 'system.memory.actual.used.pct', must: [{ term: { 'metricset.name': 'memory' } }] },
            { metric: 'load', field: 'system.load.1', must: [{ term: { 'metricset.name': 'load' } }] },
        ];

        const results = {};
        for (const q of queries) {
            try {
                const { data } = await esClient.post('/metricbeat*/_search', {
                    size: 1,
                    sort: [{ '@timestamp': { order: 'desc' } }],
                    query: {
                        bool: {
                            must: [{ term: { 'event.module': 'system' } }, ...q.must],
                        },
                    },
                    _source: [q.field, '@timestamp'],
                });
                const doc = data.hits?.hits?.[0]?._source;
                const parts = q.field.split('.');
                let val = doc;
                for (const part of parts) val = val?.[part];
                results[q.metric] = val !== undefined ? +(val * 100).toFixed(1) : null;
            } catch {
                results[q.metric] = null;
            }
        }
        res.json(results);
    } catch (err) {
        res.json({ cpu: null, memory: null, load: null });
    }
});

module.exports = router;
