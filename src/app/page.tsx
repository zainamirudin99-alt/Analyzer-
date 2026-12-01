'use client';

import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Header } from '@/components/Header';
import { NavigationDrawer } from '@/components/NavigationDrawer';
import { UploadTab } from '@/components/UploadTab';
import { AuthGate } from '@/components/AuthGate';
import { useSupabaseKeepalive } from '@/hooks/useSupabaseKeepalive';

const TabLoadingFallback = () => (
  <div className="card" style={{ padding: '24px', color: 'var(--text-secondary)', fontSize: '13.5px' }}>
    Memuat modul...
  </div>
);

const ResultsTab = dynamic(
  () => import('@/components/ResultsTab').then(m => m.ResultsTab),
  { ssr: false, loading: TabLoadingFallback }
);
const GuideTab = dynamic(
  () => import('@/components/GuideTab').then(m => m.GuideTab),
  { ssr: false, loading: TabLoadingFallback }
);
const SettingsTab = dynamic(
  () => import('@/components/SettingsTab').then(m => m.SettingsTab),
  { ssr: false, loading: TabLoadingFallback }
);
const RegressionTab = dynamic(
  () => import('@/components/RegressionTab').then(m => m.RegressionTab),
  { ssr: false, loading: TabLoadingFallback }
);
const PanelTabHub = dynamic(
  () => import('@/components/PanelTabHub').then(m => m.PanelTabHub),
  { ssr: false, loading: TabLoadingFallback }
);

export default function HomePage() {
  useSupabaseKeepalive();
  const [activeTab, setActiveTab] = useState<'upload' | 'results' | 'guide' | 'settings' | 'regression' | 'panel'>('upload');
  const [visitedTabs, setVisitedTabs] = useState<Record<string, boolean>>({ upload: true });
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const toggleButtonRef = useRef<HTMLButtonElement>(null);
  const [supabaseStatus, setSupabaseStatus] = useState({ configured: false, connected: false });
  const [refreshResultsCount, setRefreshResultsCount] = useState(0);

  const selectTab = (tab: 'upload' | 'results' | 'guide' | 'settings' | 'regression' | 'panel') => {
    setActiveTab(tab);
    setVisitedTabs(prev => (prev[tab] ? prev : { ...prev, [tab]: true }));
  };

  const checkConnection = async () => {
    try {
      const { getAuthHeaders } = await import('@/lib/account-sync');
      const res = await fetch('/api/settings', {
        headers: getAuthHeaders()
      });
      const json = await res.json();
      if (json.success && json.data?.supabase) {
        setSupabaseStatus({
          configured: json.data.supabase.configured,
          connected: json.data.supabase.connected
        });
      }
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    checkConnection();
    const handleUpdate = () => checkConnection();
    const handleWindowFocus = async () => {
      try {
        const { hydrateFromAccount } = await import('@/lib/account-sync');
        await hydrateFromAccount();
      } catch {}
      checkConnection();
    };

    window.addEventListener('analyzer-settings-changed', handleUpdate);
    window.addEventListener('storage', handleUpdate);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.removeEventListener('analyzer-settings-changed', handleUpdate);
      window.removeEventListener('storage', handleUpdate);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, []);

  const handleSuccessfulAnalysis = () => {
    setRefreshResultsCount(prev => prev + 1);
    checkConnection();
  };

  return (
    <AuthGate>
      {({ user, onLogout }) => (
        <div>
          <Header
            supabaseStatus={supabaseStatus}
            activeTab={activeTab}
            onTabChange={(tab: string) => selectTab(tab as any)}
            isDrawerOpen={isDrawerOpen}
            onToggleDrawer={() => setIsDrawerOpen(prev => !prev)}
            toggleButtonRef={toggleButtonRef}
            currentUser={user}
            onLogout={onLogout}
          />

          <NavigationDrawer
            isOpen={isDrawerOpen}
            onClose={() => setIsDrawerOpen(false)}
            activeTab={activeTab}
            onSelectTab={(tab: string) => selectTab(tab as any)}
            toggleButtonRef={toggleButtonRef}
          />

          <main className="main-container">
            <div style={{ display: activeTab === 'upload' ? 'block' : 'none' }}>
              <UploadTab
                onSuccessAnalysis={handleSuccessfulAnalysis}
                onNavigateToResults={() => selectTab('results')}
              />
            </div>

            {visitedTabs.results && (
              <div style={{ display: activeTab === 'results' ? 'block' : 'none' }}>
                <ResultsTab refreshTrigger={refreshResultsCount} />
              </div>
            )}

            {visitedTabs.guide && (
              <div style={{ display: activeTab === 'guide' ? 'block' : 'none' }}>
                <GuideTab />
              </div>
            )}

            {visitedTabs.settings && (
              <div style={{ display: activeTab === 'settings' ? 'block' : 'none' }}>
                <SettingsTab />
              </div>
            )}

            {visitedTabs.regression && (
              <div style={{ display: activeTab === 'regression' ? 'block' : 'none' }}>
                <RegressionTab />
              </div>
            )}

            {visitedTabs.panel && (
              <div style={{ display: activeTab === 'panel' ? 'block' : 'none' }}>
                <PanelTabHub />
              </div>
            )}
          </main>
        </div>
      )}
    </AuthGate>
  );
}
