import { useLocation } from 'react-router-dom';
import { useState, useEffect } from 'react';

const PAGE_TITLES = {
    '/overview': 'Overview',
    '/alerts': 'Alerts',
    '/incidents': 'Incidents',
    '/metrics': 'System Metrics',
    '/ai-triage': 'AI Alert Triage',
    '/health': 'Platform Health',
};

export default function TopBar() {
    const { pathname } = useLocation();
    const [time, setTime] = useState(new Date().toLocaleTimeString());

    useEffect(() => {
        const id = setInterval(() => setTime(new Date().toLocaleTimeString()), 1000);
        return () => clearInterval(id);
    }, []);

    return (
        <header className="topbar">
            <div className="topbar-title">{PAGE_TITLES[pathname] || 'SOC Platform'}</div>
            <div className="topbar-right">
                <div className="live-indicator">
                    <span className="live-dot" />
                    LIVE
                </div>
                <span className="topbar-time">{time}</span>
            </div>
        </header>
    );
}
