import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { AlertTriangle, ShieldAlert, Zap, Activity, GitMerge, Brain, RefreshCw } from 'lucide-react';
import { Line } from 'react-chartjs-2';
import {
    Chart as ChartJS, CategoryScale, LinearScale, PointElement,
    LineElement, Tooltip, Filler
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler);

const STAT_CARDS = [
    { key: 'totalAlerts', label: 'Total Alerts (24h)', icon: ShieldAlert, color: 'var(--primary)', iconBg: 'var(--primary-dim)' },
    { key: 'criticalAlerts', label: 'Critical Alerts', icon: AlertTriangle, color: 'var(--critical)', iconBg: 'var(--critical-dim)' },
    { key: 'openIncidents', label: 'Open Incidents', icon: GitMerge, color: 'var(--high)', iconBg: 'var(--high-dim)' },
    { key: 'falco', label: 'Falco Events', icon: Zap, color: 'var(--falco)', iconBg: 'var(--falco-dim)' },
    { key: 'wazuh', label: 'Wazuh Alerts', icon: Activity, color: 'var(--wazuh)', iconBg: 'var(--wazuh-dim)' },
    { key: 'triaged', label: 'AI Triaged', icon: Brain, color: 'var(--secondary)', iconBg: 'var(--secondary-dim)' },
];

const SEV_COLOR = { critical: 'var(--critical)', high: 'var(--high)', medium: 'var(--medium)', low: 'var(--low)', unknown: 'var(--text-muted)' };
const SRC_COLOR = { falco: 'var(--falco)', wazuh: 'var(--wazuh)', suricata: 'var(--suricata)', unknown: 'var(--text-muted)' };

export default function Overview() {
    const [stats, setStats] = useState(null);
    const [timeline, setTimeline] = useState([]);
    const [recentAlerts, setRecentAlerts] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchAll = useCallback(async () => {
        const opts = { timeout: 5000 };
        const [s, t, a] = await Promise.allSettled([
            axios.get('/api/stats', opts),
            axios.get('/api/alerts/timeline', opts),
            axios.get('/api/alerts?size=8', opts),
        ]);
        if (s.status === 'fulfilled') setStats(s.value.data);
        else setStats({ totalAlerts: 0, criticalAlerts: 0, falco: 0, wazuh: 0, suricata: 0, openIncidents: 0, triaged: 0 });
        setTimeline(t.status === 'fulfilled' ? (t.value.data || []) : []);
        setRecentAlerts(a.status === 'fulfilled' ? (a.value.data?.alerts || []) : []);
        setLoading(false);
    }, []);

    useEffect(() => {
        fetchAll();
        const id = setInterval(fetchAll, 30000);
        return () => clearInterval(id);
    }, [fetchAll]);

    const chartData = {
        labels: timeline.slice(-24).map((b) => {
            const d = new Date(b.time);
            return `${d.getHours()}:00`;
        }),
        datasets: [{
            label: 'Alerts',
            data: timeline.slice(-24).map((b) => b.count),
            borderColor: 'var(--primary)',
            backgroundColor: 'rgba(0, 212, 170, 0.08)',
            borderWidth: 2,
            fill: true,
            tension: 0.4,
            pointRadius: 0,
            pointHoverRadius: 4,
        }],
    };

    const chartOptions = {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { backgroundColor: '#1a2235', borderColor: 'rgba(0,212,170,0.3)', borderWidth: 1 } },
        scales: {
            x: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#4b5e78', font: { size: 11 } } },
            y: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#4b5e78', font: { size: 11 } }, beginAtZero: true },
        },
    };

    if (loading) return (
        <div className="loading-container">
            <div className="spinner" />
            Connecting to Elasticsearch...
        </div>
    );

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h1>Security Overview</h1>
                    <p>Real-time threat intelligence across your entire SOC stack</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={fetchAll}>
                    <RefreshCw size={14} /> Refresh
                </button>
            </div>

            {/* KPI Stats */}
            <div className="stat-grid">
                {STAT_CARDS.map(({ key, label, icon: Icon, color, iconBg }) => (
                    <div className="stat-card" key={key} style={{ '--accent-color': color }}>
                        <div className="stat-icon" style={{ background: iconBg, color }}>
                            <Icon size={20} />
                        </div>
                        <div className="stat-body">
                            <div className="stat-value">{stats?.[key] ?? '—'}</div>
                            <div className="stat-label">{label}</div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Charts row */}
            <div className="grid-2-1" style={{ marginBottom: 20 }}>
                {/* Alert timeline */}
                <div className="card">
                    <div className="card-header">
                        <span className="card-title">Alert Volume — Last 24h</span>
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>all sources</span>
                    </div>
                    <div className="chart-container">
                        {timeline.length > 0
                            ? <Line data={chartData} options={chartOptions} />
                            : <div className="empty-state"><p>No timeline data — Elasticsearch may be offline</p></div>
                        }
                    </div>
                </div>

                {/* Source breakdown */}
                <div className="card">
                    <div className="card-header">
                        <span className="card-title">Source Breakdown</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 8 }}>
                        {[
                            { label: 'Falco (Runtime)', val: stats?.falco || 0, total: stats?.totalAlerts || 1, color: 'var(--falco)' },
                            { label: 'Wazuh (Host)', val: stats?.wazuh || 0, total: stats?.totalAlerts || 1, color: 'var(--wazuh)' },
                            { label: 'Suricata (Network)', val: stats?.suricata || 0, total: stats?.totalAlerts || 1, color: 'var(--suricata)' },
                        ].map(({ label, val, total, color }) => {
                            const pct = total > 0 ? Math.round((val / total) * 100) : 0;
                            return (
                                <div key={label}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                        <span style={{ fontSize: '0.845rem', color: 'var(--text-secondary)' }}>{label}</span>
                                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color }}>{val.toLocaleString()}</span>
                                    </div>
                                    <div style={{ height: 6, background: 'var(--bg-surface)', borderRadius: 3, overflow: 'hidden' }}>
                                        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 3, transition: 'width 0.6s ease' }} />
                                    </div>
                                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 2 }}>{pct}% of total</div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Recent alerts */}
            <div className="card">
                <div className="card-header">
                    <span className="card-title">Recent Alerts</span>
                    <a href="/alerts" className="btn btn-ghost btn-sm">View All</a>
                </div>
                {recentAlerts.length === 0
                    ? <div className="empty-state"><ShieldAlert size={40} /><h3>No alerts found</h3><p>All quiet — or Elasticsearch is not connected</p></div>
                    : (
                        <div className="alerts-table-wrap">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Title</th>
                                        <th>Source</th>
                                        <th>Severity</th>
                                        <th>Host</th>
                                        <th>Source IP</th>
                                        <th>Time</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {recentAlerts.map((a) => (
                                        <tr key={a.id}>
                                            <td className="ellipsis" style={{ maxWidth: 280 }} title={a.title}>{a.title}</td>
                                            <td><span className={`badge badge-${a.source}`}>{a.source}</span></td>
                                            <td><span className={`badge badge-${a.severity}`}>{a.severity}</span></td>
                                            <td className="mono">{a.host}</td>
                                            <td className="mono" style={{ color: 'var(--text-muted)' }}>{a.srcIp || '—'}</td>
                                            <td style={{ color: 'var(--text-muted)', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                                                {a.timestamp ? new Date(a.timestamp).toLocaleString() : '—'}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )
                }
            </div>
        </div>
    );
}
