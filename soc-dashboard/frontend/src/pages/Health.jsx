import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { HeartPulse, RefreshCw, Server, Container, Database } from 'lucide-react';

const TYPE_ICON = { systemd: Server, docker: Container, es: Database };

function ServiceCard({ name, type, status, detail }) {
    const Icon = TYPE_ICON[type] || Server;
    const isUp = status === 'up';
    const isWarn = status === 'warn';
    const dotClass = isUp ? 'status-up' : isWarn ? 'status-warn' : 'status-down';
    return (
        <div className="health-card">
            <span className={`status-dot ${dotClass}`} />
            <div className="health-card-info">
                <div className="health-card-name" title={name}>{name}</div>
                <div className="health-card-type">{type} · {detail || status}</div>
            </div>
            <Icon size={14} color="var(--text-muted)" />
        </div>
    );
}

function IndexRow({ label, index, lastDoc, staleMin, status, docCount }) {
    const color = status === 'fresh' ? 'var(--status-up)' : status === 'stale' ? 'var(--status-warn)' : status === 'dead' ? 'var(--status-down)' : 'var(--text-muted)';
    return (
        <tr>
            <td style={{ fontWeight: 500 }}>{label}</td>
            <td className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{index}</td>
            <td>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="status-dot" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />
                    <span style={{ color, fontSize: '0.78rem', fontWeight: 600, textTransform: 'capitalize' }}>{status}</span>
                </span>
            </td>
            <td className="mono" style={{ fontSize: '0.75rem' }}>{docCount?.toLocaleString() || '0'}</td>
            <td style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                {staleMin !== null ? `${staleMin}m ago` : '—'}
            </td>
        </tr>
    );
}

export default function Health() {
    const [health, setHealth] = useState(null);
    const [loading, setLoading] = useState(true);

    const fetch = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await axios.get('/api/health', { timeout: 8000 });
            setHealth(data);
        } catch (e) {
            console.error(e);
            setHealth({ services: [], elasticsearch: { status: 'down' }, indices: [], ts: new Date().toISOString() });
        } finally { setLoading(false); }
    }, []);

    useEffect(() => { fetch(); const id = setInterval(fetch, 30000); return () => clearInterval(id); }, [fetch]);

    const sysdServices = health?.services?.filter((s) => s.type === 'systemd') || [];
    const dockerServices = health?.services?.filter((s) => s.type === 'docker') || [];
    const upCount = health?.services?.filter((s) => s.status === 'up').length || 0;
    const totalCount = health?.services?.length || 0;

    const esColor = health?.elasticsearch?.status === 'up' ? 'var(--status-up)' : health?.elasticsearch?.status === 'warn' ? 'var(--status-warn)' : 'var(--status-down)';

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h1>Platform Health</h1>
                    <p>Live status of all SOC services, containers, and data indices</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={fetch} disabled={loading}>
                    <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
                </button>
            </div>

            {loading && !health
                ? <div className="loading-container"><div className="spinner" />Checking all services...</div>
                : (
                    <>
                        {/* Summary bar */}
                        <div className="card" style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
                            <div>
                                <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-muted)', marginBottom: 4 }}>Services Online</div>
                                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.8rem', fontWeight: 800, color: upCount === totalCount ? 'var(--status-up)' : upCount > totalCount / 2 ? 'var(--status-warn)' : 'var(--status-down)' }}>
                                    {upCount} <span style={{ fontSize: '1rem', color: 'var(--text-muted)' }}>/ {totalCount}</span>
                                </div>
                            </div>
                            <div style={{ width: 1, height: 48, background: 'var(--border)' }} />
                            <div>
                                <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-muted)', marginBottom: 4 }}>Elasticsearch</div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span className="status-dot" style={{ background: esColor, boxShadow: `0 0 8px ${esColor}` }} />
                                    <span style={{ fontWeight: 700, color: esColor, textTransform: 'uppercase' }}>
                                        {health?.elasticsearch?.cluster?.status || health?.elasticsearch?.status || 'unknown'}
                                    </span>
                                </div>
                                {health?.elasticsearch?.cluster && (
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                                        {health.elasticsearch.cluster.number_of_nodes} node · {health.elasticsearch.cluster.active_shards} shards
                                    </div>
                                )}
                            </div>
                            <div style={{ width: 1, height: 48, background: 'var(--border)' }} />
                            <div>
                                <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--text-muted)', marginBottom: 4 }}>Last Updated</div>
                                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.845rem', color: 'var(--text-primary)' }}>
                                    {health?.ts ? new Date(health.ts).toLocaleTimeString() : '—'}
                                </div>
                            </div>
                        </div>

                        <div className="grid-2" style={{ marginBottom: 20 }}>
                            {/* Systemd services */}
                            <div className="card">
                                <div className="card-header"><span className="card-title">systemd Services</span></div>
                                <div className="health-grid">
                                    {sysdServices.map((s) => <ServiceCard key={s.name} {...s} />)}
                                </div>
                            </div>

                            {/* Docker containers */}
                            <div className="card">
                                <div className="card-header"><span className="card-title">Docker Containers</span></div>
                                <div className="health-grid">
                                    {dockerServices.length > 0
                                        ? dockerServices.map((s) => <ServiceCard key={s.name} {...s} />)
                                        : <div style={{ color: 'var(--text-muted)', fontSize: '0.845rem', gridColumn: '1/-1', padding: '12px 0' }}>No Docker containers found — check Docker socket access</div>
                                    }
                                </div>
                            </div>
                        </div>

                        {/* Index freshness */}
                        <div className="card" style={{ marginBottom: 20 }}>
                            <div className="card-header">
                                <span className="card-title">Index Freshness</span>
                                <div style={{ display: 'flex', gap: 10, fontSize: '0.72rem' }}>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><span className="status-dot status-up" /> Fresh (&lt;10m)</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><span className="status-dot status-warn" /> Stale (&lt;1h)</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><span className="status-dot status-down" /> Dead (&gt;1h)</span>
                                </div>
                            </div>
                            <div className="alerts-table-wrap">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Source</th>
                                            <th>Index Pattern</th>
                                            <th>Status</th>
                                            <th>Doc Count</th>
                                            <th>Last Doc</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(health?.indices || []).map((idx) => <IndexRow key={idx.label} {...idx} />)}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Top indices by size */}
                        {health?.indicesStats?.length > 0 && (
                            <div className="card">
                                <div className="card-header"><span className="card-title">Index Storage</span></div>
                                <div className="alerts-table-wrap">
                                    <table>
                                        <thead>
                                            <tr>
                                                <th>Index</th>
                                                <th>Documents</th>
                                                <th>Size</th>
                                                <th>Status</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {health.indicesStats
                                                .filter((i) => !i.index.startsWith('.'))
                                                .slice(0, 15)
                                                .map((i) => (
                                                    <tr key={i.index}>
                                                        <td className="mono" style={{ fontSize: '0.78rem' }}>{i.index}</td>
                                                        <td className="mono">{i.docsCount?.toLocaleString()}</td>
                                                        <td style={{ color: 'var(--text-muted)' }}>{i.size || '—'}</td>
                                                        <td>
                                                            <span style={{ fontSize: '0.75rem', color: i.status === 'open' ? 'var(--status-up)' : 'var(--status-down)' }}>
                                                                {i.status}
                                                            </span>
                                                        </td>
                                                    </tr>
                                                ))
                                            }
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </>
                )
            }
        </div>
    );
}
