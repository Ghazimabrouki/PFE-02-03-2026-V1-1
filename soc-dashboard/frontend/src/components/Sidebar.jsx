import { NavLink, useLocation } from 'react-router-dom';
import {
    LayoutDashboard, ShieldAlert, GitMerge, BarChart3,
    Brain, HeartPulse, Shield
} from 'lucide-react';

const NAV = [
    { to: '/overview', label: 'Overview', icon: LayoutDashboard },
    { to: '/alerts', label: 'Alerts', icon: ShieldAlert },
    { to: '/incidents', label: 'Incidents', icon: GitMerge },
    { to: '/metrics', label: 'Metrics', icon: BarChart3 },
    { to: '/ai-triage', label: 'AI Triage', icon: Brain },
    { to: '/health', label: 'Health', icon: HeartPulse },
];

export default function Sidebar() {
    return (
        <aside className="sidebar">
            {/* Logo */}
            <div className="sidebar-logo">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                    <Shield size={22} color="var(--primary)" strokeWidth={2.5} />
                    <span className="sidebar-logo-title">SOC Platform</span>
                </div>
                <div className="sidebar-logo-sub">Security Operations</div>
            </div>

            {/* Navigation */}
            <nav className="sidebar-nav">
                <div className="nav-section-label">Navigation</div>
                {NAV.map(({ to, label, icon: Icon }) => (
                    <NavLink key={to} to={to} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                        <Icon className="nav-icon" size={18} />
                        {label}
                    </NavLink>
                ))}
            </nav>

            {/* Footer */}
            <div className="sidebar-footer">
                <div>PFE 2025–2026</div>
                <div style={{ marginTop: 2 }}>Ghazi Mabrouki</div>
                <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: '0.68rem', color: 'var(--primary)' }}>
                    v2.0 Enterprise
                </div>
            </div>
        </aside>
    );
}
