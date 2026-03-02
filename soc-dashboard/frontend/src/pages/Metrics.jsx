import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { BarChart3, RefreshCw, Cpu, HardDrive, Wifi } from 'lucide-react';
import { Line } from 'react-chartjs-2';
import {
    Chart as ChartJS, CategoryScale, LinearScale, PointElement,
    LineElement, Tooltip, Filler, Legend
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler, Legend);

const CHART_OPTS = (color) => ({
    responsive: true, maintainAspectRatio: false,
    plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: '#1a2235', borderColor: 'rgba(0,212,170,0.3)', borderWidth: 1 },
    },
    scales: {
        x: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#4b5e78', maxTicksLimit: 8, font: { size: 10 } } },
        y: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#4b5e78', font: { size: 10 } }, beginAtZero: true, max: 100 },
    },
});

function MetricCard({ icon: Icon, label, value, unit = '%', color }) {
    const pct = Math.min(100, Math.max(0, value || 0));
    const arcColor = pct > 85 ? 'var(--critical)' : pct > 65 ? 'var(--high)' : color;
    return (
        <div className="card" style={{ textAlign: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center', marginBottom: 12 }}>
                <Icon size={16} color={arcColor} />
                <span className="card-title">{label}</span>
            </div>
            <div style={{ position: 'relative', width: 100, height: 100, margin: '0 auto 12px' }}>
                <svg viewBox="0 0 100 100" style={{ transform: 'rotate(-90deg)', width: '100%', height: '100%' }}>
                    <circle cx="50" cy="50" r="42" fill="none" stroke="var(--bg-surface)" strokeWidth="10" />
                    <circle cx="50" cy="50" r="42" fill="none" stroke={arcColor}
                        strokeWidth="10"
                        strokeDasharray={`${pct * 2.638} 263.8`}
                        strokeLinecap="round"
                        style={{ transition: 'stroke-dasharray 0.8s ease' }}
                    />
                </svg>
                <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: '1.4rem', fontWeight: 700, color: arcColor }}>{value != null ? value.toFixed(0) : '—'}</div>
                    <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>{unit}</div>
                </div>
            </div>
        </div>
    );
}

function makeDataset(label, data, color) {
    return {
        label, data,
        borderColor: color,
        backgroundColor: `${color}18`,
        borderWidth: 2, fill: true, tension: 0.4, pointRadius: 0, pointHoverRadius: 4,
    };
}

export default function Metrics() {
    const [timeline, setTimeline] = useState([]);
    const [snapshot, setSnapshot] = useState({});
    const [loading, setLoading] = useState(true);
    const [range, setRange] = useState('60');

    const fetch = useCallback(async () => {
        const opts = { timeout: 5000 };
        const [t, s] = await Promise.allSettled([
            axios.get(`/api/metrics?minutes=${range}`, opts),
            axios.get('/api/metrics/snapshot', opts),
        ]);
        setTimeline(t.status === 'fulfilled' ? (t.value.data?.timeline || []) : []);
        setSnapshot(s.status === 'fulfilled' ? (s.value.data || {}) : {});
        setLoading(false);
    }, [range]);

    useEffect(() => { fetch(); const id = setInterval(fetch, 15000); return () => clearInterval(id); }, [fetch]);

    const labels = timeline.map((b) => {
        const d = new Date(b.time);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    });
    const cpuData = timeline.map((b) => b.cpu);
    const memData = timeline.map((b) => b.memory);

    const cpuChart = { labels, datasets: [makeDataset('CPU %', cpuData, 'var(--primary)')] };
    const memChart = { labels, datasets: [makeDataset('Memory %', memData, 'var(--secondary)')] };

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h1>System Metrics</h1>
                    <p>Host performance from Metricbeat — CPU, Memory, Network</p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <select id="metrics-range" className="select" value={range} onChange={(e) => setRange(e.target.value)}>
                        <option value="30">Last 30m</option>
                        <option value="60">Last 1h</option>
                        <option value="360">Last 6h</option>
                        <option value="1440">Last 24h</option>
                    </select>
                    <button className="btn btn-ghost btn-sm" onClick={fetch}><RefreshCw size={14} /> Refresh</button>
                </div>
            </div>

            {loading
                ? <div className="loading-container"><div className="spinner" />Loading metrics...</div>
                : (
                    <>
                        {/* Snapshot gauges */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, marginBottom: 24 }}>
                            <MetricCard icon={Cpu} label="CPU Usage" value={snapshot.cpu} color="var(--primary)" />
                            <MetricCard icon={HardDrive} label="Memory" value={snapshot.memory} color="var(--secondary)" />
                            <MetricCard icon={Wifi} label="Load Avg" value={snapshot.load} unit="avg" color="var(--falco)" />
                        </div>

                        {/* Charts */}
                        <div className="grid-2" style={{ marginBottom: 20 }}>
                            <div className="card">
                                <div className="card-header"><span className="card-title">CPU Usage %</span></div>
                                <div className="chart-container">
                                    {cpuData.some((v) => v !== null)
                                        ? <Line data={cpuChart} options={CHART_OPTS('var(--primary)')} />
                                        : <div className="empty-state"><p>No CPU data from Metricbeat</p></div>
                                    }
                                </div>
                            </div>
                            <div className="card">
                                <div className="card-header"><span className="card-title">Memory Usage %</span></div>
                                <div className="chart-container">
                                    {memData.some((v) => v !== null)
                                        ? <Line data={memChart} options={CHART_OPTS('var(--secondary)')} />
                                        : <div className="empty-state"><p>No Memory data from Metricbeat</p></div>
                                    }
                                </div>
                            </div>
                        </div>

                        {/* Info notice */}
                        {timeline.length === 0 && (
                            <div className="card" style={{ borderColor: 'var(--medium-dim)', background: 'var(--medium-dim)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                    <BarChart3 size={20} color="var(--medium)" />
                                    <div>
                                        <div style={{ fontWeight: 600, marginBottom: 2 }}>Metricbeat not connected</div>
                                        <div style={{ fontSize: '0.845rem', color: 'var(--text-secondary)' }}>
                                            Run <code className="mono" style={{ background: 'var(--bg-surface)', padding: '1px 6px', borderRadius: 4 }}>sudo bash machine_metrics_setup.sh</code> to enable host metrics collection.
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </>
                )
            }
        </div>
    );
}
