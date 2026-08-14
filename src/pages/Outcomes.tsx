import { useState } from 'react';
import { Header } from '@/components/Header';
import { AppSidebar } from '@/components/AppSidebar';
import { ActiveMonitoringSection, ResurrectionRunsSection } from '@/components/outcomes';

export default function Outcomes() {
  // Active Monitoring filters
  const [activeAgent, setActiveAgent] = useState<'deal-guardian' | 'lead-monitor'>('deal-guardian');
  const [activeTimeRange, setActiveTimeRange] = useState('12');

  // Resurrection filters
  const [resAgent, setResAgent] = useState<'deal-resurrection' | 'lead-resurrection'>(
    'deal-resurrection'
  );
  const [resTimeRange, setResTimeRange] = useState('12');

  return (
    <div className="h-screen flex flex-col">
      <Header />
      <div className="flex flex-1 overflow-hidden">
        <AppSidebar />
        <main className="flex-1 overflow-auto bg-slate-50 p-6">
          <div className="space-y-10">
            <ActiveMonitoringSection
              selectedAgent={activeAgent}
              onAgentChange={setActiveAgent}
              timeRange={activeTimeRange}
              onTimeRangeChange={setActiveTimeRange}
            />

            <ResurrectionRunsSection
              selectedAgent={resAgent}
              onAgentChange={setResAgent}
              timeRange={resTimeRange}
              onTimeRangeChange={setResTimeRange}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
