const router = require('express').Router();
const axios = require('axios');

// POST /api/ai/triage — analyze a single alert with DeepSeek
router.post('/triage', async (req, res) => {
    const { ollamaUrl, ollamaModel, esClient } = req.app.locals;
    const { alert } = req.body;

    if (!alert) return res.status(400).json({ error: 'Missing alert body' });

    const prompt = buildTriagePrompt(alert);

    try {
        const response = await axios.post(
            `${ollamaUrl}/api/generate`,
            {
                model: ollamaModel,
                prompt,
                stream: false,
                options: { temperature: 0.1, num_predict: 512 },
            },
            { timeout: 60000 }
        );

        const raw = response.data?.response || '';
        const result = parseTriageResult(raw);

        // Write result to ES
        try {
            await esClient.post('/soc-triage/_doc', {
                '@timestamp': new Date().toISOString(),
                alert_id: alert.id || null,
                alert_source: alert.source,
                alert_title: alert.title,
                ...result,
                model: ollamaModel,
            });
        } catch (writeErr) {
            console.warn('[ai/triage] Could not write to ES:', writeErr.message);
        }

        res.json({ ...result, raw });
    } catch (err) {
        console.error('[ai/triage]', err.message);
        res.status(500).json({ error: 'AI service unavailable: ' + err.message });
    }
});

// POST /api/ai/triage/batch — analyze last N unprocessed alerts
router.post('/triage/batch', async (req, res) => {
    const { ollamaUrl, ollamaModel, esClient } = req.app.locals;
    const { limit = 5 } = req.body;

    try {
        // Get recent alerts not yet triaged
        const { data } = await esClient.post('/falco-events*,wazuh-alerts*/_search', {
            size: parseInt(limit),
            sort: [{ '@timestamp': { order: 'desc' } }],
            query: {
                bool: {
                    must: [{ range: { '@timestamp': { gte: 'now-1h' } } }],
                    must_not: [{ exists: { field: 'soc_triaged' } }],
                },
            },
        });

        const hits = data.hits?.hits || [];
        const results = [];

        for (const hit of hits) {
            try {
                const alert = normalizeMinimal(hit);
                const prompt = buildTriagePrompt(alert);
                const response = await axios.post(
                    `${ollamaUrl}/api/generate`,
                    { model: ollamaModel, prompt, stream: false, options: { temperature: 0.1, num_predict: 256 } },
                    { timeout: 45000 }
                );
                const raw = response.data?.response || '';
                const triage = parseTriageResult(raw);
                results.push({ id: hit._id, alert, triage });

                // Save to ES
                await esClient.post('/soc-triage/_doc', {
                    '@timestamp': new Date().toISOString(),
                    alert_id: hit._id,
                    alert_source: alert.source,
                    alert_title: alert.title,
                    ...triage,
                    model: ollamaModel,
                });
            } catch (e) {
                console.warn('[batch] skip', hit._id, e.message);
            }
        }

        res.json({ processed: results.length, results });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/ai/triage/results — latest triage results from ES
router.get('/triage/results', async (req, res) => {
    const { esClient } = req.app.locals;
    const { size = 20 } = req.query;
    try {
        const { data } = await esClient.post('/soc-triage*/_search', {
            size: parseInt(size),
            sort: [{ '@timestamp': { order: 'desc' } }],
        });
        res.json({ results: (data.hits?.hits || []).map((h) => ({ id: h._id, ...h._source })) });
    } catch {
        res.json({ results: [] });
    }
});

// GET /api/ai/status — check if Ollama is alive
router.get('/status', async (req, res) => {
    const { ollamaUrl, ollamaModel } = req.app.locals;
    try {
        const response = await axios.get(`${ollamaUrl}/api/tags`, { timeout: 5000 });
        const models = (response.data?.models || []).map((m) => m.name);
        const modelReady = models.some((m) => m.includes(ollamaModel.split(':')[0]));
        res.json({ online: true, models, modelReady, activeModel: ollamaModel });
    } catch {
        res.json({ online: false, models: [], modelReady: false, activeModel: ollamaModel });
    }
});

// --- Helpers ---

function buildTriagePrompt(alert) {
    return `You are an expert SOC analyst. Analyze the following security alert and respond ONLY in valid JSON.

Alert:
- Source: ${alert.source}
- Title: ${alert.title}
- Severity: ${alert.severity}
- Host: ${alert.host}
- Source IP: ${alert.srcIp || 'unknown'}
- Timestamp: ${alert.timestamp}
- Raw data summary: ${JSON.stringify(alert.raw || {}).slice(0, 500)}

Respond with exactly this JSON structure (no markdown, no explanation, just JSON):
{
  "verdict": "true_positive" | "false_positive" | "needs_review",
  "confidence": 0-100,
  "severity_assessment": "critical" | "high" | "medium" | "low",
  "explanation": "brief 1-2 sentence explanation",
  "recommended_action": "brief recommended response action",
  "ioc_indicators": ["list", "of", "IOCs", "if", "any"],
  "mitre_tactic": "MITRE ATT&CK tactic if applicable or null"
}`;
}

function parseTriageResult(raw) {
    try {
        // Strip any markdown code fences
        const clean = raw.replace(/```json?/gi, '').replace(/```/g, '').trim();
        // Extract JSON object
        const match = clean.match(/\{[\s\S]*\}/);
        if (match) return JSON.parse(match[0]);
    } catch { }
    return {
        verdict: 'needs_review',
        confidence: 0,
        severity_assessment: 'unknown',
        explanation: raw.slice(0, 200),
        recommended_action: 'Manual review required',
        ioc_indicators: [],
        mitre_tactic: null,
    };
}

function normalizeMinimal(hit) {
    const src = hit._source;
    const index = hit._index || '';
    return {
        id: hit._id,
        source: index.includes('falco') ? 'falco' : index.includes('wazuh') ? 'wazuh' : 'suricata',
        title: src.rule?.description || src.rule || src.output || 'Alert',
        severity: 'unknown',
        host: src.host?.name || src.agent?.name || 'unknown',
        srcIp: src.source?.ip || null,
        timestamp: src['@timestamp'],
        raw: src,
    };
}

module.exports = router;
