import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Sidebar from './components/Sidebar';
import TopBar from './components/TopBar';
import Overview from './pages/Overview';
import Alerts from './pages/Alerts';
import Incidents from './pages/Incidents';
import Metrics from './pages/Metrics';
import AITriage from './pages/AITriage';
import Health from './pages/Health';

export default function App() {
    return (
        <BrowserRouter>
            <div className="app-layout">
                <Sidebar />
                <div className="main-area">
                    <TopBar />
                    <div className="page-content">
                        <Routes>
                            <Route path="/" element={<Navigate to="/overview" replace />} />
                            <Route path="/overview" element={<Overview />} />
                            <Route path="/alerts" element={<Alerts />} />
                            <Route path="/incidents" element={<Incidents />} />
                            <Route path="/metrics" element={<Metrics />} />
                            <Route path="/ai-triage" element={<AITriage />} />
                            <Route path="/health" element={<Health />} />
                        </Routes>
                    </div>
                </div>
            </div>
        </BrowserRouter>
    );
}
