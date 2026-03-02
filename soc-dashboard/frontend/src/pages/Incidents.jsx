import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { GitMerge, RefreshCw, X, ChevronDown } from 'lucide-react';

export default function Incidents() {
    const [incidents, setIncidents] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('');
    const [selected, setSelected] = useState(null);

    const fetch = useCallback(async () => {
        setLoading(true);
        try {
            const params = { size: 50 };
            if (filter) params.severity = filter;
            const { data } = await axios.get('/api/incidents', { params, timeout: 5000 });
            setIncidents(data.incidents || []);
            setTotal(data.total || 0);
        } catch { setIncidents([]); }
        finally { setLoading(false); }
    }, [filter]);

    useEffect(() => { fetch(); const id = setInterval(fetch, 30000); return () => clearInterval(id); }, [fetch]);

    const updateStatus = async (id, status) => {
        try {
            await axios.patch(`/api/incidents/${id}/status`, { status });
            fetch();
        } catch (e) { console.error(e); }
    };

    const severityMap = { critical: 'badge-critical', high: 'badge-high', medium: 'badge-medium', low: 'badge-low' };
    const statusMap = { open: 'badge-open', investigating: 'badge-investigating', resolved: 'badge-resolved' };

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h1>Correlated Incidents</h1>
                    <p>{total} incidents found — cross-source threat correlation</p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <select id="incident-filter" className="select" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ minWidth: 140 }}>
                        <option value="">All Severities</option>
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                    </select>
                    <button className="btn btn-ghost btn-sm" onClick={fetch}><RefreshCw size={14} /> Refresh</button>
                </div>
            </div>

            {loading
                ? <div className="loading-container"><div className="spinner" />Loading incidents...</div>
                : incidents.length === 0
                    ? (
                        <div className="empty-state">
                            <GitMerge size={48} />
                            <h3>No Incidents Found</h3>
                            <p>The correlation engine has not detected any multi-source incidents yet.<br />Make sure the SOC correlator service is running.</p>
                        </div>
                    )
                    : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            {incidents.map((inc) => (
                                <div
                                    key={inc.id}
                                    className="card"
                                    style={{ cursor: 'pointer', borderLeft: `3px solid var(--${inc.severity || 'medium'})` }}
                                    onClick={() => setSelected(selected?.id === inc.id ? null : inc)}
                                >
                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                                        <div style={{ flex: 1 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                                                <span className={`badge ${severityMap[inc.severity] || 'badge-unknown'}`}>{inc.severity || 'unknown'}</span>
                                                <span className={`badge ${statusMap[inc.status] || 'badge-unknown'}`}>{inc.status || 'open'}</span>
                                                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{inc.rule_name || 'Correlation Rule'}</span>
                                            </div>
                                            <div style={{ fontWeight: 600, marginBottom: 6 }}>{inc.title || 'Correlated Incident'}</div>
                                            <div style={{ fontSize: '0.845rem', color: 'var(--text-secondary)', marginBottom: 8 }}>{inc.description}</div>
                                            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                                                {inc.affected_hosts?.length > 0 && (
                                                    <div style={{ fontSize: '0.78rem' }}>
                                                        <span style={{ color: 'var(--text-muted)' }}>Hosts: </span>
                                                        <span className="mono">{inc.affected_hosts.join(', ')}</span>
                                                    </div>
                                                )}
                                                {inc.source_ips?.length > 0 && (
                                                    <div style={{ fontSize: '0.78rem' }}>
                                                        <span style={{ color: 'var(--text-muted)' }}>IPs: </span>
                                                        <span className="mono">{inc.source_ips.join(', ')}</span>
                                                    </div>
                                                )}
                                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                                    {inc.alert_count} alerts · {inc['@timestamp'] ? new Date(inc['@timestamp']).toLocaleString() : '—'}
                                                </div>
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                            <div style={{ display: 'flex', gap: 6 }}>
                                                {inc.sources?.map((s) => <span key={s} className={`badge badge-${s}`}>{s}</span>)}
                                            </div>
                                            {inc.score !== undefined && (
                                                <div style={{ textAlign: 'right' }}>
                                                    <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Risk Score</div>
                                                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.4rem', fontWeight: 700, color: inc.score >= 80 ? 'var(--critical)' : inc.score >= 50 ? 'var(--high)' : 'var(--medium)' }}>
                                                        {inc.score}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Expanded detail */}
                                    {selected?.id === inc.id && (
                                        <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }} onClick={(e) => e.stopPropagation()}>
                                            <div style={{ display: 'flex', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
                                                <span style={{ fontSize: '0.845rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Update Status:</span>
                                                {['open', 'investigating', 'resolved'].map((s) => (
                                                    <button key={s} className={`btn btn-sm ${inc.status === s ? 'btn-primary' : 'btn-ghost'}`} onClick={() => updateStatus(inc.id, s)}>
                                                        {s}
                                                    </button>
                                                ))}
                                            </div>
                                            {inc.correlated_alerts?.length > 0 && (
                                                <div>
                                                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600, marginBottom: 6 }}>CORRELATED ALERTS</div>
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                        {inc.correlated_alerts.slice(0, 5).map((a, i) => (
                                                            <div key={i} style={{ background: 'var(--bg-surface)', borderRadius: 6, padding: '6px 10px', fontSize: '0.78rem', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                                                                {a.source} · {a.title || a.id}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )
            }
        </div>
    );
}
