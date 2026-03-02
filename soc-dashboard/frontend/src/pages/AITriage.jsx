import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { Brain, Send, RefreshCw, CheckCircle, XCircle, AlertCircle, Zap, Clock } from 'lucide-react';

const SAMPLE_ALERT = {
    source: 'falco',
    title: 'Read sensitive file untrusted',
    severity: 'high',
    host: 'prod-server-01',
    srcIp: null,
    timestamp: new Date().toISOString(),
    raw: { priority: 'Warning', rule: 'Read sensitive file untrusted', output_fields: { 'proc.name': 'cat', 'fd.name': '/etc/shadow', 'user.name': 'root' } },
};

function VerdictBadge({ verdict }) {
    if (verdict === 'true_positive') return <span className="verdict-badge verdict-tp"><CheckCircle size={14} /> True Positive</span>;
    if (verdict === 'false_positive') return <span className="verdict-badge verdict-fp"><XCircle size={14} /> False Positive</span>;
    return <span className="verdict-badge verdict-nr"><AlertCircle size={14} /> Needs Review</span>;
}

export default function AITriage() {
    const [aiStatus, setAiStatus] = useState(null);
    const [alertJson, setAlertJson] = useState(JSON.stringify(SAMPLE_ALERT, null, 2));
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(false);
    const [history, setHistory] = useState([]);
    const [batchLoading, setBatchLoading] = useState(false);
    const [error, setError] = useState(null);

    const checkStatus = useCallback(async () => {
        try {
            const { data } = await axios.get('/api/ai/status');
            setAiStatus(data);
        } catch { setAiStatus({ online: false }); }
    }, []);

    const fetchHistory = useCallback(async () => {
        try {
            const { data } = await axios.get('/api/ai/triage/results?size=10');
            setHistory(data.results || []);
        } catch { setHistory([]); }
    }, []);

    useEffect(() => {
        checkStatus();
        fetchHistory();
    }, [checkStatus, fetchHistory]);

    const handleAnalyze = async () => {
        setError(null);
        setResult(null);
        setLoading(true);
        try {
            let alert;
            try { alert = JSON.parse(alertJson); } catch { setError('Invalid JSON — please fix the alert payload'); setLoading(false); return; }
            const { data } = await axios.post('/api/ai/triage', { alert }, { timeout: 90000 });
            setResult(data);
            fetchHistory();
        } catch (e) {
            setError(e.response?.data?.error || e.message);
        } finally { setLoading(false); }
    };

    const handleBatch = async () => {
        setBatchLoading(true);
        setError(null);
        try {
            const { data } = await axios.post('/api/ai/triage/batch', { limit: 5 }, { timeout: 300000 });
            fetchHistory();
            alert(`✅ Batch complete: ${data.processed} alert(s) triaged`);
        } catch (e) {
            setError(e.message);
        } finally { setBatchLoading(false); }
    };

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h1>AI Alert Triage</h1>
                    <p>DeepSeek-R1 powered alert classification — true positive, false positive, or needs review</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => { checkStatus(); fetchHistory(); }}>
                    <RefreshCw size={14} /> Refresh
                </button>
            </div>

            {/* AI Status Banner */}
            <div className="card" style={{ marginBottom: 20, borderColor: aiStatus?.online ? 'var(--wazuh-dim)' : 'var(--critical-dim)', background: aiStatus?.online ? 'rgba(52,211,153,0.05)' : 'var(--critical-dim)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Brain size={22} color={aiStatus?.online ? 'var(--wazuh)' : 'var(--critical)'} />
                    <div>
                        <div style={{ fontWeight: 600, marginBottom: 2 }}>
                            {aiStatus?.online ? `DeepSeek AI Online` : 'DeepSeek AI Offline'}
                        </div>
                        <div style={{ fontSize: '0.845rem', color: 'var(--text-secondary)' }}>
                            {aiStatus?.online
                                ? `Model: ${aiStatus.activeModel} · ${aiStatus.modelReady ? '✅ Model ready' : '⏳ Model may not be loaded yet'}`
                                : 'Ollama service is not reachable on localhost:11434 — start it with: docker compose up -d'}
                        </div>
                    </div>
                    <div style={{ marginLeft: 'auto' }}>
                        <span className={`badge ${aiStatus?.online ? 'badge-low' : 'badge-critical'}`}>
                            {aiStatus?.online ? 'ONLINE' : 'OFFLINE'}
                        </span>
                    </div>
                </div>
            </div>

            <div className="grid-1-2">
                {/* Input Panel */}
                <div>
                    <div className="card" style={{ marginBottom: 16 }}>
                        <div className="card-header">
                            <span className="card-title">Alert Payload</span>
                            <button className="btn btn-ghost btn-sm" onClick={() => setAlertJson(JSON.stringify(SAMPLE_ALERT, null, 2))}>
                                Load Sample
                            </button>
                        </div>
                        <textarea
                            id="alert-payload"
                            className="input"
                            style={{ minHeight: 240, fontSize: '0.78rem' }}
                            value={alertJson}
                            onChange={(e) => setAlertJson(e.target.value)}
                            placeholder="Paste your alert JSON here..."
                            spellCheck={false}
                        />
                        {error && (
                            <div style={{ marginTop: 10, padding: '10px 12px', background: 'var(--critical-dim)', borderRadius: 8, color: 'var(--critical)', fontSize: '0.845rem', border: '1px solid rgba(255,68,102,0.3)' }}>
                                ⚠️ {error}
                            </div>
                        )}
                        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                            <button id="btn-analyze" className="btn btn-primary" style={{ flex: 1 }} onClick={handleAnalyze} disabled={loading || !aiStatus?.online}>
                                {loading ? <><div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> Analyzing...</> : <><Send size={15} /> Analyze Alert</>}
                            </button>
                            <button id="btn-batch" className="btn btn-outline" onClick={handleBatch} disabled={batchLoading || !aiStatus?.online} title="Analyze 5 most recent ES alerts">
                                {batchLoading ? <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> : <Zap size={15} />}
                            </button>
                        </div>
                    </div>
                </div>

                {/* Result Panel */}
                <div>
                    {result ? (
                        <div className="triage-result">
                            <div style={{ display: 'flex', align: 'center', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
                                <VerdictBadge verdict={result.verdict} />
                                <span className={`badge badge-${result.severity_assessment || 'unknown'}`}>{result.severity_assessment}</span>
                            </div>

                            <div style={{ marginBottom: 12 }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>Confidence</div>
                                <div style={{ display: 'flex', align: 'center', gap: 8 }}>
                                    <div className="confidence-bar" style={{ flex: 1 }}>
                                        <div className="confidence-fill" style={{ width: `${result.confidence || 0}%` }} />
                                    </div>
                                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.845rem', color: 'var(--primary)', minWidth: 36 }}>{result.confidence}%</span>
                                </div>
                            </div>

                            <div style={{ marginBottom: 12 }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Explanation</div>
                                <div style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>{result.explanation}</div>
                            </div>

                            <div style={{ marginBottom: 12 }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Recommended Action</div>
                                <div style={{ background: 'var(--bg-surface)', borderRadius: 8, padding: '10px 14px', fontSize: '0.845rem', color: 'var(--primary)', border: '1px solid var(--border)' }}>
                                    {result.recommended_action}
                                </div>
                            </div>

                            {result.mitre_tactic && (
                                <div style={{ marginBottom: 12 }}>
                                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>MITRE ATT&CK</div>
                                    <span className="badge badge-wazuh">{result.mitre_tactic}</span>
                                </div>
                            )}

                            {result.ioc_indicators?.length > 0 && (
                                <div>
                                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>IOC Indicators</div>
                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {result.ioc_indicators.map((ioc, i) => (
                                            <span key={i} className="mono" style={{ background: 'var(--bg-surface)', padding: '3px 10px', borderRadius: 4, fontSize: '0.78rem', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>{ioc}</span>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="card" style={{ textAlign: 'center', padding: '40px 20px' }}>
                            <Brain size={48} style={{ opacity: 0.2, margin: '0 auto 12px', display: 'block' }} />
                            <div style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>
                                {aiStatus?.online ? 'Paste an alert JSON and click Analyze' : 'Start Ollama to enable AI triage'}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* History */}
            {history.length > 0 && (
                <div className="card" style={{ marginTop: 24 }}>
                    <div className="card-header">
                        <span className="card-title">Recent Triage History</span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{history.length} results</span>
                    </div>
                    <div className="alerts-table-wrap">
                        <table>
                            <thead>
                                <tr>
                                    <th>Alert Title</th>
                                    <th>Source</th>
                                    <th>Verdict</th>
                                    <th>Severity</th>
                                    <th>Confidence</th>
                                    <th>Time</th>
                                </tr>
                            </thead>
                            <tbody>
                                {history.map((h) => (
                                    <tr key={h.id}>
                                        <td className="ellipsis" style={{ maxWidth: 240 }}>{h.alert_title}</td>
                                        <td><span className={`badge badge-${h.alert_source}`}>{h.alert_source}</span></td>
                                        <td>
                                            {h.verdict === 'true_positive' && <span className="badge badge-critical">True Positive</span>}
                                            {h.verdict === 'false_positive' && <span className="badge badge-low">False Positive</span>}
                                            {h.verdict === 'needs_review' && <span className="badge badge-medium">Needs Review</span>}
                                        </td>
                                        <td><span className={`badge badge-${h.severity_assessment}`}>{h.severity_assessment}</span></td>
                                        <td>
                                            <div style={{ display: 'flex', align: 'center', gap: 6 }}>
                                                <div className="confidence-bar" style={{ width: 60 }}>
                                                    <div className="confidence-fill" style={{ width: `${h.confidence || 0}%` }} />
                                                </div>
                                                <span className="mono" style={{ fontSize: '0.75rem' }}>{h.confidence}%</span>
                                            </div>
                                        </td>
                                        <td style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                            {h['@timestamp'] ? new Date(h['@timestamp']).toLocaleString() : '—'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
