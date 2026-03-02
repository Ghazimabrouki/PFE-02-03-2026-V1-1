const router = require('express').Router();

// GET /api/incidents — correlated incidents from soc-incidents-* index
router.get('/', async (req, res) => {
    const { esClient } = req.app.locals;
    const { from = 0, size = 20, status, severity } = req.query;

    try {
        const must = [];
        if (status) must.push({ term: { status } });
        if (severity) must.push({ term: { severity } });

        const body = {
            from: parseInt(from),
            size: parseInt(size),
            sort: [{ '@timestamp': { order: 'desc' } }],
            query: must.length ? { bool: { must } } : { match_all: {} },
        };

        const { data } = await esClient.post('/soc-incidents*/_search', body);
        res.json({
            total: data.hits?.total?.value || 0,
            incidents: (data.hits?.hits || []).map((h) => ({ id: h._id, ...h._source })),
        });
    } catch (err) {
        if (err.response?.status === 404) return res.json({ total: 0, incidents: [] });
        res.json({ total: 0, incidents: [] });
    }
});

// GET /api/incidents/:id — single incident detail
router.get('/:id', async (req, res) => {
    const { esClient } = req.app.locals;
    try {
        const { data } = await esClient.get(`/soc-incidents*/_doc/${req.params.id}`);
        res.json({ id: data._id, ...data._source });
    } catch {
        res.status(404).json({ error: 'Incident not found' });
    }
});

// PATCH /api/incidents/:id/status — update incident status
router.patch('/:id/status', async (req, res) => {
    const { esClient } = req.app.locals;
    const { status, note } = req.body;
    try {
        await esClient.post(`/soc-incidents/_update/${req.params.id}`, {
            doc: { status, note, updated_at: new Date().toISOString() },
        });
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
