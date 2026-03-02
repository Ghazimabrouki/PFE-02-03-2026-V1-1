import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { ShieldAlert, Search, Filter, RefreshCw, X, ChevronLeft, ChevronRight } from 'lucide-react';

const PAGE_SIZE = 25;

export default function Alerts() {
    const [alerts, setAlerts] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [page, setPage] = useState(0);
    const [search, setSearch] = useState('');
    const [severity, setSeverity] = useState('');
    const [source, setSource] = useState('');
    const [hours, setHours] = useState('24');
    const [selected, setSelected] = useState(null);

    const fetchAlerts = useCallback(async () => {
        setLoading(true);
        try {
            const params = { from: page * PAGE_SIZE, size: PAGE_SIZE, hours };
            if (search) params.q = search;
            if (severity) params.severity = severity;
            if (source) params.source = source;
            const { data } = await axios.get('/api/alerts', { params, timeout: 5000 });
            setAlerts(data.alerts || []);
            setTotal(data.total || 0);
        } catch (e) {
            setAlerts([]);
        } finally {
            setLoading(false);
        }
    }, [page, search, severity, source, hours]);

    useEffect(() => { fetchAlerts(); }, [fetchAlerts]);
    useEffect(() => { setPage(0); }, [search, severity, source, hours]);

    const totalPages = Math.ceil(total / PAGE_SIZE);

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h1>Alerts</h1>
                    <p>{total.toLocaleString()} alerts found</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={fetchAlerts}>
                    <RefreshCw size={14} /> Refresh
                </button>
            </div>

            {/* Filters */}
            <div className="filters-bar">
                <div style={{ position: 'relative', flex: 1, maxWidth: 300 }}>
                    <Search size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input
                        id="alert-search"
                        className="input"
                        style={{ paddingLeft: 32 }}
                        placeholder="Search alerts..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                <select id="alert-severity" className="select" value={severity} onChange={(e) => setSeverity(e.target.value)}>
                    <option value="">All Severities</option>
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                </select>
                <select id="alert-source" className="select" value={source} onChange={(e) => setSource(e.target.value)}>
                    <option value="">All Sources</option>
                    <option value="falco">Falco</option>
                    <option value="wazuh">Wazuh</option>
                    <option value="suricata">Suricata</option>
                </select>
                <select id="alert-hours" className="select" value={hours} onChange={(e) => setHours(e.target.value)}>
                    <option value="1">Last 1h</option>
                    <option value="6">Last 6h</option>
                    <option value="24">Last 24h</option>
                    <option value="72">Last 3d</option>
                    <option value="168">Last 7d</option>
                </select>
                {(search || severity || source) && (
                    <button className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); setSeverity(''); setSource(''); }}>
                        <X size={14} /> Clear
                    </button>
                )}
            </div>

            {/* Table */}
            <div className="card" style={{ padding: 0 }}>
                {loading
                    ? <div className="loading-container"><div className="spinner" />Loading alerts...</div>
                    : alerts.length === 0
                        ? <div className="empty-state"><ShieldAlert size={40} /><h3>No alerts found</h3><p>Try adjusting your filters or time range</p></div>
                        : (
                            <div className="alerts-table-wrap">
                                <table>
                                    <thead>
                                        <tr>
                                            <th style={{ paddingLeft: 20 }}>Title</th>
                                            <th>Source</th>
                                            <th>Severity</th>
                                            <th>Host</th>
                                            <th>Source IP</th>
                                            <th>Time</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {alerts.map((a) => (
                                            <tr key={a.id} onClick={() => setSelected(a)}>
                                                <td className="ellipsis" style={{ maxWidth: 300, paddingLeft: 20 }} title={a.title}>{a.title}</td>
                                                <td><span className={`badge badge-${a.source}`}>{a.source}</span></td>
                                                <td>
                                                    <span className={`badge badge-${a.severity}`}>
                                                        {a.severity === 'critical' ? '🔴' : a.severity === 'high' ? '🟠' : a.severity === 'medium' ? '🟡' : '🟢'} {a.severity}
                                                    </span>
                                                </td>
                                                <td className="mono" style={{ fontSize: '0.78rem' }}>{a.host}</td>
                                                <td className="mono" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{a.srcIp || '—'}</td>
                                                <td style={{ color: 'var(--text-muted)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                                                    {a.timestamp ? new Date(a.timestamp).toLocaleString() : '—'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )
                }

                {/* Pagination */}
                {totalPages > 1 && (
                    <div className="pagination" style={{ padding: '12px 0' }}>
                        <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0}>
                            <ChevronLeft size={16} />
                        </button>
                        <span style={{ fontSize: '0.845rem', color: 'var(--text-secondary)' }}>
                            Page {page + 1} of {totalPages}
                        </span>
                        <button className="btn btn-ghost btn-sm btn-icon" onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))} disabled={page >= totalPages - 1}>
                            <ChevronRight size={16} />
                        </button>
                    </div>
                )}
            </div>

            {/* Detail Modal */}
            {selected && (
                <div className="modal-overlay" onClick={() => setSelected(null)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <div>
                                <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 6 }} className="ellipsis">{selected.title}</div>
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                    <span className={`badge badge-${selected.source}`}>{selected.source}</span>
                                    <span className={`badge badge-${selected.severity}`}>{selected.severity}</span>
                                </div>
                            </div>
                            <button className="btn btn-ghost btn-icon" onClick={() => setSelected(null)}><X size={18} /></button>
                        </div>
                        <div className="modal-body">
                            <div className="info-grid" style={{ marginBottom: 16 }}>
                                <div className="info-item"><label>Host</label><span className="mono">{selected.host}</span></div>
                                <div className="info-item"><label>Source IP</label><span className="mono">{selected.srcIp || '—'}</span></div>
                                <div className="info-item"><label>Index</label><span className="mono" style={{ fontSize: '0.75rem' }}>{selected.index}</span></div>
                                <div className="info-item"><label>Time</label><span>{selected.timestamp ? new Date(selected.timestamp).toLocaleString() : '—'}</span></div>
                            </div>
                            <hr className="divider" />
                            <div style={{ fontWeight: 600, fontSize: '0.78rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Raw Payload</div>
                            <pre className="mono" style={{
                                background: 'var(--bg-surface)', borderRadius: 8, padding: 14,
                                fontSize: '0.73rem', color: 'var(--text-secondary)', overflow: 'auto',
                                maxHeight: 300, border: '1px solid var(--border)'
                            }}>
                                {JSON.stringify(selected.raw, null, 2)}
                            </pre>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
