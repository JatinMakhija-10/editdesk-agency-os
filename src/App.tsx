import React, { useCallback, useEffect, useState } from 'react';
import {
  Clapperboard,
  Command,
  ExternalLink,
  IndianRupee,
  LayoutGrid,
  Lock,
  Plus,
  Settings,
  Smartphone,
  Terminal,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api } from './api';
import { AiAssistantPage } from './components/AiAssistantPage';
import { ClientsPage } from './components/ClientsPage';
import { EditorsPage } from './components/EditorsPage';
import { FinancesPage } from './components/FinancesPage';
import {
  CsvImportModal,
  MobileConnectModal,
  OrderModal,
  RecordPaymentModal,
  RecordPayoutModal,
  SettingsModal,
} from './components/Modals';
import { OrdersPage } from './components/OrdersPage';
import { OverviewPage } from './components/OverviewPage';
import type {
  AgentAction,
  AgentLogItem,
  AiCommandResponse,
  AppTab,
  Order,
  OrdersFilterPreset,
  WorkspaceSnapshot,
} from './types';

type Tab = AppTab;

const SERVICE_DOT_COLORS: Record<string, string> = {
  Shorts: '#f5b841',
  'Video Edit': '#4cc38a',
  'Script Writing': '#5b9cf6',
  'Website Blogs': '#e06c9f',
  'Static Ads': '#f5b841',
  'Instagram Posts': '#9b8afb',
  'Menu Design': '#9b8afb',
  Thumbnails: '#5b9cf6',
  Other: '#85858b',
};

const StudioMark: React.FC<{ size?: number }> = ({ size = 26 }) => (
  <img
    src="/logo.png"
    alt="SYN Studio"
    width={size}
    height={size}
    style={{ width: size, height: size }}
    className="shrink-0 object-contain"
  />
);

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authorized, setAuthorized] = useState(true);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [isCloudRuntime, setIsCloudRuntime] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');
  const [liveSync, setLiveSync] = useState(false);
  const [toast, setToast] = useState<{ msg: string; isErr?: boolean } | null>(null);

  // Modals
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [paymentModalClient, setPaymentModalClient] = useState<number | undefined | null>(null);
  const [payoutModalEditor, setPayoutModalEditor] = useState<number | undefined | null>(null);
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [quickAiInput, setQuickAiInput] = useState('');
  const [submittedAiPrompt, setSubmittedAiPrompt] = useState('');
  const [jarvisFocusNonce, setJarvisFocusNonce] = useState(0);
  const [ordersFilterPreset, setOrdersFilterPreset] = useState<OrdersFilterPreset | null>(null);

  // Jarvis text-chat & command state
  const [autoSaveCommands, setAutoSaveCommands] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('editdesk_chat_autorun');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const setAutoRun = useCallback((val: boolean) => {
    setAutoSaveCommands(val);
    try {
      localStorage.setItem('editdesk_chat_autorun', String(val));
    } catch {
      // ignore
    }
  }, []);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentLog, setAgentLog] = useState<AgentLogItem[]>([]);
  const [agentDrafts, setAgentDrafts] = useState<any[]>([]);
  const [lastAgentResponse, setLastAgentResponse] = useState<AiCommandResponse | null>(null);
  const [chatBanner, setChatBanner] = useState<{
    text: string;
    actions?: AgentAction[];
  } | null>(null);

  const notify = useCallback((msg: string, isErr = false) => {
    setToast({ msg: msg.replace(/!+$/, ''), isErr });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const auth = await api.authStatus();
      setIsCloudRuntime(Boolean(auth.cloudRuntime));
      setAuthorized(auth.authorized);
      setAuthChecked(true);
      if (!auth.authorized) return;
      const snap = await api.getWorkspace();
      setSnapshot(snap);
      if (auth.cloudRuntime) setLiveSync(true);
    } catch (err: any) {
      if (err.pinRequired) {
        setAuthorized(false);
        setAuthChecked(true);
      } else {
        notify(err.message || 'Failed to load workspace', true);
      }
    }
  }, [notify]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!authorized) return;
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    const refreshSilent = () => {
      if (disposed) return;
      api.getWorkspace().then((s) => {
        if (!disposed) {
          setSnapshot(s);
          if (isCloudRuntime) setLiveSync(true);
        }
      }).catch(() => {
        if (!disposed && isCloudRuntime) setLiveSync(false);
      });
    };

    const connectSse = () => {
      if (isCloudRuntime) {
        setLiveSync(true);
      } else {
        timer = setTimeout(() => {
          if (disposed) return;
          es = new EventSource('/api/events');
          es.onopen = () => setLiveSync(true);
          es.onmessage = (ev) => {
            try {
              const data = JSON.parse(ev.data);
              if (data.reason && data.reason !== 'connected') {
                refreshSilent();
              }
            } catch {
              // ignore ping
            }
          };
          es.onerror = () => {
            setLiveSync(false);
            // Serverless/cloud fallback: close SSE retry loop and rely on clean polling
            es?.close();
            es = null;
          };
        }, 150);
      }

      // Periodic sync & app-foreground refresh (handles both published cloud & Desktop cloud sync)
      pollTimer = setInterval(refreshSilent, 10000);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshSilent();
    };

    if (document.readyState === 'complete') {
      connectSse();
    } else {
      window.addEventListener('load', connectSse, { once: true });
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', refreshSilent);

    return () => {
      disposed = true;
      window.removeEventListener('load', connectSse);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refreshSilent);
      if (timer) clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      es?.close();
      setLiveSync(false);
    };
  }, [authorized, isCloudRuntime]);

  const executeAgentActions = useCallback(
    async (actions: AgentAction[], currentSnap: WorkspaceSnapshot | null) => {
      for (const act of actions) {
        if (act.type === 'navigate') {
          if (act.ordersFilter) {
            setOrdersFilterPreset({ ...act.ordersFilter, nonce: Date.now() });
          }
          setTab(act.tab);
        } else if (act.type === 'open_modal') {
          if (act.modal === 'new_order') {
            setEditingOrder(null);
            setShowOrderModal(true);
          } else if (act.modal === 'edit_order' && act.order_id && currentSnap) {
            const found = currentSnap.orders.find((o) => o.id === act.order_id);
            if (found) {
              setEditingOrder(found);
              setShowOrderModal(true);
            }
          } else if (act.modal === 'payment') {
            setPaymentModalClient(act.client_id ?? undefined);
          } else if (act.modal === 'payout') {
            setPayoutModalEditor(act.editor_id ?? undefined);
          } else if (act.modal === 'settings') {
            setShowSettingsModal(true);
          } else if (act.modal === 'mobile') {
            setShowMobileModal(true);
          } else if (act.modal === 'csv') {
            setShowCsvModal(true);
          }
        } else if (act.type === 'whatsapp_reminder') {
          try {
            await navigator.clipboard?.writeText(act.message);
          } catch {
            // ignore clipboard permissions
          }
          notify(`Reminder ready for ${act.client_name}`);
        } else if (act.type === 'export_data') {
          const url = act.format === 'backup' ? '/api/export/backup.json' : '/api/export/orders.csv';
          const a = document.createElement('a');
          a.href = url;
          a.download = act.format === 'backup' ? 'editdesk-backup.json' : 'editdesk-orders.csv';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          notify(`Exported ${act.format.toUpperCase()}`);
        } else if (act.type === 'sync_cloud') {
          try {
            if (isCloudRuntime) {
              const fresh = await api.getWorkspace();
              setSnapshot(fresh);
              notify('Cloud workspace refreshed');
            } else {
              const synced = await api.syncPushCloud();
              setSnapshot(synced.snapshot);
              notify('Synced to cloud');
            }
          } catch (err: any) {
            notify(err.message || 'Cloud sync not configured', true);
          }
        } else if (act.type === 'sync_sheet') {
          try {
            const res = await api.sheetsSync();
            setSnapshot(res.snapshot);
            notify(`Synced ${res.syncedRows} rows to Google Sheet`);
          } catch (err: any) {
            notify(err.message || 'Configure Google Sheet webhook in Settings', true);
          }
        } else if (act.type === 'open_sheet') {
          const url =
            act.url ||
            currentSnap?.settings?.sheets_spreadsheet_url ||
            'https://docs.google.com/spreadsheets/d/1j4EvYPNuIJclRkiN75GtOdu-ARrEI--FPZZSZiC91Ug/edit';
          window.open(url, '_blank', 'noopener,noreferrer');
          notify('Opened Google Sheet');
        }
      }
    },
    [isCloudRuntime, notify]
  );

  const runAgentCommand = useCallback(
    async (
      rawText: string,
      opts?: { autoExecute?: boolean }
    ) => {
      const q = rawText.trim();
      if (!q) return;
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const userId = `${Date.now()}-u`;
      setAgentLog((prev) => [
        {
          id: userId,
          role: 'user',
          text: q,
          timestamp: nowTime,
        },
        ...prev.slice(0, 39),
      ]);

      setAgentBusy(true);
      try {
        const useAuto = opts?.autoExecute ?? Boolean(snapshot?.settings?.ai_auto_fulfill || autoSaveCommands);
        const recentHistory = [...agentLog.slice(0, 8)]
          .reverse()
          .map((item) => ({ role: item.role, text: item.text }));
        const res = await api.runAiCommand(q, useAuto, recentHistory);
        const latestSnap = res.snapshot || snapshot;
        if (res.autoExecuted && res.snapshot) {
          setSnapshot(res.snapshot);
          notify('Executed & saved to ledger');
        }

        const actions = Array.isArray(res.actions) ? res.actions : [];
        if (actions.length > 0) {
          await executeAgentActions(actions, latestSnap);
        }

        const pending = res.autoExecuted ? [] : res.drafts || [];
        setLastAgentResponse(res);
        setAgentDrafts(pending);
        if (res.autoExecuted || pending.length === 0) {
          setSubmittedAiPrompt('');
        }

        // If drafts remain pending for manual input/confirm, surface Jarvis tab cleanly
        if (pending.length > 0 && !res.autoExecuted) {
          setTab('ai');
        }

        const summaryText = res.spoken_summary || res.answer;
        setAgentLog((prev) => [
          {
            id: `${Date.now()}-a`,
            role: 'assistant',
            text: res.answer,
            spokenText: summaryText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            actions,
            warnings: res.warnings,
            mode: res.mode,
            autoExecuted: res.autoExecuted,
          },
          ...prev.slice(0, 39),
        ]);

        if (tab !== 'ai') {
          setChatBanner({ text: summaryText, actions });
        }
      } catch (err: any) {
        notify(err.message || 'Jarvis command failed', true);
      } finally {
        setAgentBusy(false);
      }
    },
    [agentLog, autoSaveCommands, executeAgentActions, notify, snapshot, tab]
  );

  useEffect(() => {
    if (!chatBanner || chatBanner.actions?.some((a) => a.type === 'whatsapp_reminder')) return;
    const t = setTimeout(() => setChatBanner(null), 8000);
    return () => clearTimeout(t);
  }, [chatBanner]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setTab('ai');
        setJarvisFocusNonce((n) => n + 1);
      } else if (e.key === 'Escape') {
        setShowOrderModal(false);
        setEditingOrder(null);
        setPaymentModalClient(null);
        setPayoutModalEditor(null);
        setShowMobileModal(false);
        setShowSettingsModal(false);
        setShowCsvModal(false);
        setChatBanner(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    try {
      await api.verifyPin(pinInput);
      setAuthorized(true);
      setPinInput('');
      const snap = await api.getWorkspace();
      setSnapshot(snap);
    } catch (err: any) {
      setPinError(err.message || 'Incorrect PIN');
    }
  };

  if (!authChecked) {
    return (
      <div className="relative flex min-h-screen flex-col items-center justify-center gap-3 text-[13px] text-[#b4ada2]">
        <div className="liquid-canvas" aria-hidden="true" />
        <div className="glass-card relative z-10 flex flex-col items-center gap-3 rounded-3xl px-8 py-6">
          <StudioMark size={40} />
          <span>Loading SYN Studio</span>
        </div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="relative flex min-h-screen items-center justify-center p-6">
        <div className="liquid-canvas" aria-hidden="true" />
        <form
          onSubmit={handlePinSubmit}
          className="glass-modal relative z-10 w-full max-w-xs space-y-5 rounded-[28px] p-7 text-center"
        >
          <div className="glass-pill mx-auto flex h-16 w-16 items-center justify-center rounded-2xl">
            <StudioMark size={42} />
          </div>
          <div>
            <div className="flex items-center justify-center gap-1.5 text-[17px] font-medium tracking-[-0.01em] text-[#f5f3ef]">
              <Lock className="h-3.5 w-3.5 text-[#f0b94b]" strokeWidth={1.7} />
              <span>SYN Studio</span>
            </div>
            <p className="mt-1 text-[13px] text-[#a39c92]">
              Enter your owner PIN to unlock
            </p>
          </div>
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="••••"
            className="glass-input h-12 w-full rounded-2xl text-center font-mono text-xl tracking-[0.42em]"
          />
          {pinError && <div className="text-xs text-[#ef5b60]">{pinError}</div>}
          <button
            type="submit"
            className="studio-gold-btn h-11 w-full rounded-2xl text-[13.5px] font-semibold active:scale-[0.98]"
          >
            Unlock
          </button>
        </form>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="relative flex min-h-screen flex-col items-center justify-center gap-3 text-[13px] text-[#b4ada2]">
        <div className="liquid-canvas" aria-hidden="true" />
        <div className="glass-card relative z-10 flex flex-col items-center gap-3 rounded-3xl px-8 py-6">
          <StudioMark size={40} />
          <span>Opening ledger</span>
        </div>
      </div>
    );
  }

  const navItems: { id: Tab; label: string; icon: React.ComponentType<any>; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    {
      id: 'orders',
      label: 'Orders',
      icon: Clapperboard,
      count: snapshot.kpis.active_orders,
    },
    { id: 'clients', label: 'Clients', icon: Users },
    {
      id: 'editors',
      label: 'Editors',
      icon: Wallet,
      count: snapshot.editors.filter((e) => e.payout_due > 0).length || undefined,
    },
    { id: 'finances', label: 'Finances', icon: IndianRupee },
    { id: 'ai', label: 'Jarvis', icon: Terminal },
  ];

  return (
    <div
      className={
        tab === 'ai'
          ? 'relative flex h-[100dvh] flex-col overflow-hidden text-[#f5f3ef] md:flex-row'
          : 'relative flex min-h-screen flex-col text-[#f5f3ef] md:flex-row'
      }
    >
      {/* Ambient Liquid Glass Light Field */}
      <div className="liquid-canvas" aria-hidden="true" />

      {/* Desktop Floating Glass Sidebar */}
      <aside className="relative z-20 hidden shrink-0 p-3 pr-0 md:sticky md:top-0 md:flex md:h-screen md:w-[252px] lg:w-[264px]">
        <div className="glass-sidebar flex h-full w-full flex-col justify-between overflow-y-auto rounded-[24px] p-4">
        <div>
          {/* Brand Header */}
          <div className="flex h-10 items-center justify-between px-2">
            <div className="flex items-center gap-2.5">
              <StudioMark size={26} />
              <span className="text-[15px] font-semibold tracking-[-0.015em] text-[#f5f3ef]">
                {snapshot.settings.agency_name}
              </span>
            </div>
            <span
              className="glass-pill inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium text-[#c5beb3]"
              title={liveSync ? 'Live synced across desktop and iPhone' : 'Reconnecting'}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveSync ? 'bg-[#43c68a] shadow-[0_0_8px_rgba(67,198,138,0.8)]' : 'bg-[#f0b94b]'
                }`}
              />
              {liveSync ? 'Live' : 'Sync'}
            </span>
          </div>

          {/* Sidebar Command Search Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cmd = quickAiInput.trim();
              if (!cmd) return;
              setSubmittedAiPrompt(cmd);
              setQuickAiInput('');
              runAgentCommand(cmd, { autoExecute: autoSaveCommands });
            }}
            className="glass-input mt-4 flex h-9 items-center justify-between gap-1.5 rounded-xl px-2.5 focus-within:border-[#f0b94b]/50"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Command className="h-3.5 w-3.5 shrink-0 text-[#9c958a]" strokeWidth={1.6} />
              <input
                value={quickAiInput}
                onChange={(e) => setQuickAiInput(e.target.value)}
                placeholder="Ask JARVIS"
                className="w-full bg-transparent text-[13px] text-[#f5f3ef] placeholder-[#8c857b] focus:outline-none"
              />
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <kbd className="rounded-md border border-white/[0.08] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#a39c92]">
                ⌘K
              </kbd>
            </div>
          </form>

          {/* Navigation Group */}
          <div className="mt-6">
            <div className="mb-2 px-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#847e74]">
              Navigation
            </div>
            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setTab(item.id)}
                    className={`flex h-9 w-full items-center justify-between rounded-xl px-2.5 text-[13.5px] ${
                      active
                        ? 'studio-nav-active font-medium text-[#f8f5ef]'
                        : 'border border-transparent font-normal text-[#b0a99e] hover:bg-white/[0.06] hover:text-[#f5f3ef]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="flex w-4 items-center justify-center">
                        <Icon
                          className={`h-4 w-4 ${active ? 'text-[#f0b94b]' : 'text-[#8f887d]'}`}
                          strokeWidth={1.6}
                        />
                      </span>
                      <span>{item.label}</span>
                    </span>
                    {item.count !== undefined && item.count > 0 && (
                      <span className="rounded-full bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[#cfc8bc]">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Service Mix Summary Dots */}
          {snapshot.categoryBreakdown.length > 0 && (
            <div className="mt-6 border-t border-white/[0.07] pt-5">
              <div className="mb-2 px-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#847e74]">
                Services
              </div>
              <div className="space-y-0.5">
                {snapshot.categoryBreakdown.slice(0, 6).map((cat) => (
                  <button
                    key={cat.category}
                    onClick={() => setTab('orders')}
                    className="flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[13px] text-[#b0a99e] hover:bg-white/[0.06] hover:text-[#f5f3ef]"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: SERVICE_DOT_COLORS[cat.category] || '#85858b',
                        }}
                      />
                      <span className="truncate">{cat.category}</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-[#8c857b]">
                      {cat.orders}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Utility Links */}
        <div className="mt-6 border-t border-white/[0.07] pt-3">
          <div className="mb-2 px-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#847e74]">
            Device
          </div>
          <div className="space-y-1">
            <button
              onClick={() => setShowMobileModal(true)}
              className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-[#b0a99e] hover:bg-white/[0.06] hover:text-[#f5f3ef]"
            >
              <span className="flex w-4 items-center justify-center">
                <Smartphone className="h-4 w-4 text-[#8f887d]" strokeWidth={1.6} />
              </span>
              <span>Connect iPhone</span>
            </button>
            <button
              onClick={() => setShowSettingsModal(true)}
              className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-[#b0a99e] hover:bg-white/[0.06] hover:text-[#f5f3ef]"
            >
              <span className="flex w-4 items-center justify-center">
                <Settings className="h-4 w-4 text-[#8f887d]" strokeWidth={1.6} />
              </span>
              <span>Settings</span>
            </button>
          </div>
        </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div
        className={
          tab === 'ai'
            ? 'relative z-10 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
            : 'relative z-10 flex min-w-0 flex-1 flex-col'
        }
      >
        {/* Translucent Liquid Glass Top Bar */}
        <header className="pt-safe glass-topbar sticky top-0 z-30 px-4 md:px-8">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4">
            {/* Mobile Brand */}
            <div className="flex items-center gap-2 md:hidden">
              <StudioMark size={24} />
              <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#f5f3ef]">
                {snapshot.settings.agency_name}
              </span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveSync ? 'bg-[#43c68a] shadow-[0_0_8px_rgba(67,198,138,0.8)]' : 'bg-[#f0b94b]'
                }`}
              />
            </div>

            {/* Desktop Quiet Breadcrumb */}
            <div className="hidden items-center gap-2 text-[13px] font-medium text-[#c5beb3] md:flex">
              {(() => {
                const activeItem = navItems.find((n) => n.id === tab);
                const ActiveIcon = activeItem?.icon || LayoutGrid;
                return (
                  <>
                    <ActiveIcon className="h-4 w-4 text-[#f0b94b]" strokeWidth={1.6} />
                    <span>{activeItem?.label || 'Overview'}</span>
                  </>
                );
              })()}
            </div>

            {/* Primary Header Action */}
            <div className="flex items-center gap-2">
              {tab !== 'ai' && (
                <button
                  type="button"
                  onClick={() => {
                    setTab('ai');
                    setJarvisFocusNonce((n) => n + 1);
                  }}
                  title="Open JARVIS Chat (Ctrl+K)"
                  className="glass-btn inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium text-[#e8e2d8]"
                >
                  <Terminal className="h-3.5 w-3.5 text-[#f0b94b]" strokeWidth={1.8} />
                  <span className="hidden sm:inline">Jarvis</span>
                </button>
              )}

              <button
                onClick={() => setShowMobileModal(true)}
                className="glass-btn flex h-9 w-9 items-center justify-center rounded-full text-[#cfc8bc] md:hidden"
                aria-label="Connect iPhone"
              >
                <Smartphone className="h-4 w-4" strokeWidth={1.6} />
              </button>
              <button
                onClick={() => setShowSettingsModal(true)}
                className="glass-btn flex h-9 w-9 items-center justify-center rounded-full text-[#cfc8bc] md:hidden"
                aria-label="Settings"
              >
                <Settings className="h-4 w-4" strokeWidth={1.6} />
              </button>
              <button
                onClick={() => {
                  setEditingOrder(null);
                  setShowOrderModal(true);
                }}
                aria-label="New order"
                className="studio-gold-btn inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold active:scale-[0.98]"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} />
                <span className="hidden sm:inline">New order</span>
              </button>
            </div>
          </div>
        </header>

        {/* Page View */}
        <main
          className={
            tab === 'ai'
              ? 'animate-studio-enter mx-auto flex min-h-0 w-full max-w-[1160px] flex-1 flex-col overflow-hidden px-3 pt-2 pb-[calc(78px+max(10px,env(safe-area-inset-bottom)))] md:px-6 md:pt-3 md:pb-5'
              : 'animate-studio-enter mx-auto w-full max-w-[1440px] flex-1 p-4 pb-28 md:p-8 md:pb-12'
          }
        >
          {tab === 'overview' && (
            <OverviewPage
              snapshot={snapshot}
              onRecordPayment={(clientId) => setPaymentModalClient(clientId)}
              onRecordPayout={(editorId) => setPayoutModalEditor(editorId)}
              onOpenOrder={(o) => {
                setEditingOrder(o);
                setShowOrderModal(true);
              }}
              onNavigate={setTab}
              onNotify={notify}
            />
          )}

          {tab === 'orders' && (
            <OrdersPage
              snapshot={snapshot}
              onRefresh={setSnapshot}
              onNewOrder={() => {
                setEditingOrder(null);
                setShowOrderModal(true);
              }}
              onOpenOrder={(o) => {
                setEditingOrder(o);
                setShowOrderModal(true);
              }}
              onImportCsv={() => setShowCsvModal(true)}
              onNotify={notify}
              commandFilter={ordersFilterPreset}
            />
          )}

          {tab === 'clients' && (
            <ClientsPage
              snapshot={snapshot}
              onRefresh={setSnapshot}
              onRecordPayment={(clientId) => setPaymentModalClient(clientId)}
              onOpenOrder={(o) => {
                setEditingOrder(o);
                setShowOrderModal(true);
              }}
              onNotify={notify}
            />
          )}

          {tab === 'editors' && (
            <EditorsPage
              snapshot={snapshot}
              onRefresh={setSnapshot}
              onRecordPayout={(editorId) => setPayoutModalEditor(editorId)}
              onOpenOrder={(o) => {
                setEditingOrder(o);
                setShowOrderModal(true);
              }}
              onNotify={notify}
            />
          )}

          {tab === 'finances' && (
            <FinancesPage
              snapshot={snapshot}
              onRefresh={setSnapshot}
              onRecordPayment={(clientId) => setPaymentModalClient(clientId)}
              onRecordPayout={(editorId) => setPayoutModalEditor(editorId)}
              onNotify={notify}
            />
          )}

          {tab === 'ai' && (
            <AiAssistantPage
              snapshot={snapshot}
              onRefresh={setSnapshot}
              onNotify={notify}
              autoRun={autoSaveCommands}
              onSetAutoRun={setAutoRun}
              sessionLog={agentLog}
              pendingDrafts={agentDrafts}
              lastResponse={lastAgentResponse}
              busy={agentBusy}
              onRunCommand={runAgentCommand}
              onAppendLog={(items) => setAgentLog((prev) => [...items, ...prev.slice(0, 39)])}
              onUpdateDrafts={setAgentDrafts}
              onClearDrafts={() => {
                setAgentDrafts([]);
                setLastAgentResponse(null);
              }}
              onClearLog={() => setAgentLog([])}
              initialPrompt={submittedAiPrompt}
              focusNonce={jarvisFocusNonce}
            />
          )}
        </main>
      </div>

      {/* Mobile Floating Liquid Glass Dock */}
      <nav
        aria-label="Primary navigation"
        className="glass-dock fixed inset-x-3 bottom-[max(10px,env(safe-area-inset-bottom))] z-40 grid grid-cols-6 rounded-[24px] p-1.5 md:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`relative flex flex-col items-center justify-center rounded-[18px] py-2 text-[10.5px] font-medium ${
                active
                  ? 'studio-nav-active text-[#f8f5ef]'
                  : 'text-[#9e978c] hover:text-[#f5f3ef]'
              }`}
            >
              <Icon
                className={`mb-0.5 h-[17px] w-[17px] ${active ? 'text-[#f0b94b]' : ''}`}
                strokeWidth={active ? 1.9 : 1.6}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modals */}
      {showOrderModal && (
        <OrderModal
          snapshot={snapshot}
          existingOrder={editingOrder}
          onClose={() => {
            setShowOrderModal(false);
            setEditingOrder(null);
          }}
          onRefresh={setSnapshot}
          onNotify={notify}
        />
      )}

      {paymentModalClient !== null && (
        <RecordPaymentModal
          snapshot={snapshot}
          initialClientId={paymentModalClient}
          onClose={() => setPaymentModalClient(null)}
          onRefresh={setSnapshot}
          onNotify={notify}
        />
      )}

      {payoutModalEditor !== null && (
        <RecordPayoutModal
          snapshot={snapshot}
          initialEditorId={payoutModalEditor}
          onClose={() => setPayoutModalEditor(null)}
          onRefresh={setSnapshot}
          onNotify={notify}
        />
      )}

      {showMobileModal && (
        <MobileConnectModal
          onClose={() => setShowMobileModal(false)}
          onRefresh={setSnapshot}
          onNotify={notify}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          snapshot={snapshot}
          isCloudRuntime={isCloudRuntime}
          onClose={() => setShowSettingsModal(false)}
          onRefresh={setSnapshot}
          onOpenCsvImport={() => setShowCsvModal(true)}
          onNotify={notify}
        />
      )}

      {showCsvModal && (
        <CsvImportModal
          onClose={() => setShowCsvModal(false)}
          onRefresh={setSnapshot}
          onNotify={notify}
        />
      )}

      {/* Floating Liquid Glass Jarvis Quick Reply Dock */}
      {((agentBusy && tab !== 'ai') || chatBanner) && (
        <div className="glass-modal fixed bottom-24 left-1/2 z-50 w-[min(92vw,460px)] -translate-x-1/2 rounded-2xl p-3.5 md:bottom-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <span
                className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                  agentBusy ? 'bg-[#f0b94b]' : 'bg-[#43c68a]'
                }`}
              />
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#b4ada2]">
                  {agentBusy ? 'JARVIS · Processing' : 'JARVIS'}
                </div>
                <div className="mt-1 line-clamp-3 text-[#f5f3ef]">
                  {chatBanner?.text || 'Running command…'}
                </div>
                {chatBanner?.actions &&
                  chatBanner.actions.some((a) => a.type === 'whatsapp_reminder') && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {chatBanner.actions
                        .filter(
                          (a): a is Extract<AgentAction, { type: 'whatsapp_reminder' }> =>
                            a.type === 'whatsapp_reminder'
                        )
                        .map((a, i) => (
                          <a
                            key={i}
                            href={a.waUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-7 items-center gap-1 rounded-full bg-[#43c68a]/15 px-3 text-[11px] font-medium text-[#43c68a]"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Send WhatsApp ({a.client_name})
                          </a>
                        ))}
                    </div>
                  )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {tab !== 'ai' && (
                <button
                  type="button"
                  onClick={() => {
                    setChatBanner(null);
                    setTab('ai');
                  }}
                  className="glass-pill rounded-full px-2.5 py-1 text-[11px] text-[#d5cec2] hover:text-[#f8f5ef]"
                >
                  Chat
                </button>
              )}
              <button
                type="button"
                onClick={() => setChatBanner(null)}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#9c958a] hover:bg-white/[0.08] hover:text-[#f5f3ef]"
                aria-label="Close Jarvis dock"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Liquid Glass Toast Notification */}
      {toast && (
        <div className="glass-toast fixed bottom-24 right-4 z-[70] flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-medium text-[#f5f3ef] md:bottom-6">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              toast.isErr ? 'bg-[#ef5b60]' : 'bg-[#43c68a]'
            }`}
          />
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
