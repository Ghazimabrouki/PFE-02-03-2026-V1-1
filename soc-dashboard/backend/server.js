require('dotenv').config();
const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Disable SSL verification for self-signed certs
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// ES client helper
const esClient = axios.create({
  baseURL: process.env.ES_URL || 'https://localhost:9200',
  auth: {
    username: process.env.ES_USERNAME || 'elastic',
    password: process.env.ES_PASSWORD || 'changeme',
  },
  headers: { 'Content-Type': 'application/json' },
  timeout: 5000,
});

// Make ES client available to routes
app.locals.esClient = esClient;
app.locals.ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
app.locals.ollamaModel = process.env.OLLAMA_MODEL || 'deepseek-r1:14b';

// Routes
app.use('/api/alerts', require('./routes/alerts'));
app.use('/api/health', require('./routes/health'));
app.use('/api/metrics', require('./routes/metrics'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/incidents', require('./routes/incidents'));
app.use('/api/stats', require('./routes/stats'));

// Readiness probe
app.get('/ready', (_req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// Global error handler
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err.message);
  res.status(500).json({ error: err.message });
});

app.listen(PORT, () => {
  console.log(`[SOC Backend] Listening on port ${PORT}`);
  console.log(`[SOC Backend] Elasticsearch: ${process.env.ES_URL}`);
});
