import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { api, formatINR, ORDER_CATEGORIES, PRODUCTION_STAGES, todayIso } from '../api';
import type {
  AgentAction,
  AgentLogItem,
  AiCommandResponse,
  WorkspaceSnapshot,
} from '../types';

interface AiAssistantPageProps {
  snapshot: WorkspaceSnapshot;
  onRefresh: (snap: WorkspaceSnapshot) => void;
  onNotify: (msg: string, isErr?: boolean) => void;
  autoRun: boolean;
  onSetAutoRun: (v: boolean) => void;
  sessionLog: AgentLogItem[];
  pendingDrafts: any[];
  lastResponse: AiCommandResponse | null;
  busy: boolean;
  onRunCommand: (
    text: string,
    opts?: { autoExecute?: boolean }
  ) => Promise<void>;
  onAppendLog: (items: AgentLogItem[]) => void;
  onUpdateDrafts: React.Dispatch<React.SetStateAction<any[]>>;
  onClearDrafts: () => void;
  onClearLog: () => void;
  initialPrompt?: string;
  focusNonce?: number;
}

const HERO_PILLS: { label: string; prompt: string }[] = [
  { label: 'Brief me', prompt: 'brief me' },
  { label: 'Unpaid', prompt: 'who owes me money?' },
  { label: 'Unassigned', prompt: 'unassigned orders' },
  { label: 'Open sheet', prompt: 'open sheet' },
];

const QUICK_MENU: { label: string; items: { title: string; command: string }[] }[] = [
  {
    label: 'Orders',
    items: [
      { title: 'Order + exact editor pay', command: 'shilpa launch reel 1000 aryan 450' },
      { title: 'Rate pending order', command: 'shilpa morning routine reel' },
      { title: 'Unassigned order', command: 'adarsh reel 500 unassigned' },
      { title: 'Pipe shorthand', command: 'sam | podcast edit | 1400 | ayan | 600' },
    ],
  },
  {
    label: 'Update',
    items: [
      { title: 'Set editor pay', command: 'SYN0001 ayan 500' },
      { title: 'Client + editor price', command: 'SYN0001 price 1000 editor cost 450' },
      { title: 'Mark delivered', command: 'mark last order delivered' },
      { title: 'Delete order', command: 'delete SYN0001' },
    ],
  },
  {
    label: 'Money',
    items: [
      { title: 'Who owes me?', command: 'who owes me money?' },
      { title: 'Editor payouts due', command: 'who to pay' },
      { title: 'Record client payment', command: 'shilpa sent 1000' },
      { title: 'Send WhatsApp reminder', command: 'remind shilpa' },
    ],
  },
  {
    label: 'Sheet',
    items: [
      { title: 'Open Syntra - 2027', command: 'open sheet' },
      { title: 'View 2026 Archive', command: 'open 2026 sheet' },
      { title: 'Sync 2027 Sheet', command: 'sync sheet' },
      { title: 'Daily briefing', command: 'brief me' },
    ],
  },
];

function formatActionChipLabel(act: AgentAction): string {
  if (act.label) return act.label;
  switch (act.type) {
    case 'navigate':
      return `Opened ${act.tab}`;
    case 'open_modal':
      return `Opened ${act.modal.replace('_', ' ')}`;
    case 'whatsapp_reminder':
      return `WhatsApp · ${act.client_name}`;
    case 'export_data':
      return `Exported ${act.format.toUpperCase()}`;
    case 'sync_cloud':
      return 'Synced to cloud';
    case 'sync_sheet':
      return 'Synced to Sheet';
    case 'open_sheet':
      return 'Opened Sheet';
    default:
      return 'Done';
  }
}

function renderFormattedText(text: string): React.ReactNode {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-[#fffaf0]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={i}
          className="rounded-md border border-[#f0b94b]/20 bg-[#f0b94b]/10 px-1.5 py-0.5 font-mono text-[12px] text-[#f7cc6c]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function parseQuickNumber(text: string): number | null {
  const rupee = text.match(/(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?/i);
  if (!rupee) return null;
  const n = Number(rupee[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return rupee[2] ? Math.round(n * 1000 * 100) / 100 : Math.round(n * 100) / 100;
}

const inputCls =
  'glass-input h-10 w-full rounded-xl px-3 text-[16px] placeholder-[#8c857b] sm:h-9 sm:text-[13px]';
const labelCls = 'mb-1 block text-[11px] font-medium text-[#a39a8e]';

export const AiAssistantPage: React.FC<AiAssistantPageProps> = ({
  snapshot,
  onRefresh,
  onNotify,
  autoRun,
  onSetAutoRun,
  sessionLog,
  pendingDrafts,
  lastResponse,
  busy,
  onRunCommand,
  onAppendLog,
  onUpdateDrafts,
  onClearDrafts,
  onClearLog,
  initialPrompt = '',
  focusNonce = 0,
}) => {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const [activeMenuTab, setActiveMenuTab] = useState(0);
  const [draftOnly, setDraftOnly] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialPrompt.trim()) setPrompt(initialPrompt);
  }, [initialPrompt]);

  useEffect(() => {
    if (focusNonce > 0) inputRef.current?.focus();
  }, [focusNonce]);

  // Auto-grow composer cleanly (max 120px) without a raw resize handle
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [prompt]);

  const chronologicalLog = useMemo(() => [...sessionLog].reverse(), [sessionLog]);
  const hasConversation = chronologicalLog.length > 0 || pendingDrafts.length > 0 || busy;

  useEffect(() => {
    if (hasConversation) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [chronologicalLog.length, pendingDrafts.length, busy, hasConversation]);

  const handleConfirmAll = async () => {
    if (pendingDrafts.length === 0) return;
    setSaving(true);
    try {
      let latestSnap = snapshot;
      const orderDrafts = pendingDrafts.filter((d) => d.type === 'order');
      const otherDrafts = pendingDrafts.filter((d) => d.type !== 'order');

      if (orderDrafts.length > 1) {
        const res = await api.createBatchOrders(orderDrafts);
        latestSnap = res.snapshot;
      } else if (orderDrafts.length === 1) {
        const res = await api.createOrder(orderDrafts[0]);
        latestSnap = res.snapshot;
      }

      for (const d of otherDrafts) {
        if (d.type === 'client_payment') {
          const res = await api.recordPayment({
            client_id: d.client_id,
            client_name: d.client_name,
            payment_date: d.payment_date || todayIso(),
            amount: Number(d.amount),
            method: d.method || 'UPI',
            mode: d.mode || 'fifo',
            notes: d.notes || 'Added via Jarvis',
          });
          latestSnap = res.snapshot;
        } else if (d.type === 'editor_payout') {
          const res = await api.recordEditorPayout({
            editor_id: d.editor_id,
            editor_name: d.editor_name,
            payout_date: d.payout_date || todayIso(),
            amount: Number(d.amount),
            method: d.method || 'UPI',
            mode: d.mode || 'fifo',
            notes: d.notes || 'Added via Jarvis',
          });
          latestSnap = res.snapshot;
        } else if (d.type === 'expense') {
          const res = await api.recordExpense(d);
          latestSnap = res.snapshot;
        } else if (d.type === 'order_update') {
          const res = await api.updateOrder(d.order_id, d.patch);
          latestSnap = res.snapshot;
        } else if (d.type === 'order_delete') {
          const res = await api.deleteOrder(d.order_id, {
            force: true,
            removeExclusivePayments: Boolean(d.removeExclusivePayments),
          });
          latestSnap = res.snapshot;
        } else if (d.type === 'client') {
          const res = await api.saveClient(d);
          latestSnap = res.snapshot;
        } else if (d.type === 'editor') {
          const res = await api.saveEditor(d);
          latestSnap = res.snapshot;
        }
      }

      const savedCount = pendingDrafts.length;
      const latestCode = latestSnap.orders[0]?.order_code;
      const deletedCount = otherDrafts.filter((d) => d.type === 'order_delete').length;
      const summaryMsg =
        deletedCount > 0 && orderDrafts.length === 0
          ? `Deleted ${deletedCount} order(s)`
          : orderDrafts.length > 0 && latestCode
          ? `Saved ${orderDrafts.length} order(s) · ${latestCode}`
          : `Saved ${savedCount} update(s)`;

      onRefresh(latestSnap);
      onClearDrafts();
      setSavedBanner(summaryMsg);
      onNotify(summaryMsg);
    } catch (err: any) {
      onNotify(err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const tryRefinePendingOrderDraft = (q: string): boolean => {
    if (pendingDrafts.length !== 1 || pendingDrafts[0].type !== 'order') return false;
    const lower = q.toLowerCase();
    const words = q.trim().split(/\s+/);
    if (words.length > 8) return false;
    if (/^(brief|who|what|how|which|open|show|delete|remove|paid|pay|remind|export|find|check|orders?\s+by|add\s+(client|editor))\b/i.test(lower)) {
      return false;
    }

    const cur = pendingDrafts[0];
    const patch: Record<string, any> = {};
    const changes: string[] = [];

    const titleMatch = q.match(/^(?:title|topic|video)\s*:\s*(.+)$/i);
    if (titleMatch) {
      const nextTitle = titleMatch[1].trim();
      patch.title = nextTitle.charAt(0).toUpperCase() + nextTitle.slice(1);
      changes.push(`title → **${patch.title}**`);
    }

    const clientMatch = q.match(/^client\s*:\s*(.+)$/i);
    if (clientMatch) {
      const cname = clientMatch[1].trim();
      const found = snapshot.clients.find((c) => c.name.toLowerCase() === cname.toLowerCase());
      patch.client_id = found?.id ?? null;
      patch.client_name = found?.name ?? cname;
      changes.push(`client → **${patch.client_name}**`);
    }

    const matchedEd = /\b(unassigned|no\s+editor|without\s+editor)\b/i.test(lower)
      ? null
      : snapshot.editors.find((e) =>
          new RegExp(`\\b${e.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)
        ) || null;

    if (/\b(unassigned|no\s+editor|without\s+editor)\b/i.test(lower)) {
      patch.editor_id = null;
      patch.editor_name = '';
      patch.editor_cost = 0;
      changes.push('editor → **Unassigned**');
    } else if (matchedEd && !/\b(paid|pay\s+out|payout)\b/i.test(lower)) {
      patch.editor_id = matchedEd.id;
      patch.editor_name = matchedEd.name;
      if (matchedEd.is_self) patch.editor_cost = 0;
      changes.push(`editor → **${matchedEd.name}**`);
    }

    const edCostMatch = q.match(/\b(?:editor(?:'s)?\s+(?:cost|price|fee|pay|rate)|pay\s+(?:editor|[a-z]+)|cost|fee)\s*(?:is|=|:|of|to)?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?\s*k?)/i);
    const clientPriceMatch = q.match(/\b(?:client(?:'s)?\s+(?:price|amount|rate)|price|amount|rate|charge|bill)\s*(?:is|=|:|of)?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?\s*k?)/i);
    if (edCostMatch) {
      const n = parseQuickNumber(edCostMatch[1]);
      if (n !== null) {
        patch.editor_cost = n;
        changes.push(`editor pay → **${formatINR(n)}**`);
      }
    }
    if (clientPriceMatch && !/\beditor\b/i.test(q.slice(Math.max(0, (clientPriceMatch.index ?? 0) - 8), (clientPriceMatch.index ?? 0) + 10))) {
      const n = parseQuickNumber(clientPriceMatch[1]);
      if (n !== null) {
        patch.amount = n;
        changes.push(`client price → **${formatINR(n)}**`);
      }
    }
    if (!edCostMatch && !clientPriceMatch && !titleMatch && !clientMatch) {
      const numMatch = q.match(/(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?/i);
      if (numMatch) {
        const val = parseQuickNumber(numMatch[0]);
        if (val !== null) {
          if (matchedEd) {
            patch.editor_cost = val;
            changes.push(`editor pay → **${formatINR(val)}**`);
          } else {
            patch.amount = val;
            changes.push(`client price → **${formatINR(val)}**`);
          }
        }
      }
    }

    const catMap: [RegExp, string][] = [
      [/^(?:shorts?|reels?)$/i, 'Shorts'],
      [/^(?:video|video\s+edit)$/i, 'Video Edit'],
      [/^(?:static\s+ads?|ads?)$/i, 'Static Ads'],
      [/^thumbnails?$/i, 'Thumbnails'],
      [/^(?:script|script\s+writing)$/i, 'Script Writing'],
      [/^(?:blog|website\s+blogs?)$/i, 'Website Blogs'],
      [/^(?:instagram\s+posts?|posts?)$/i, 'Instagram Posts'],
      [/^(?:menu|menu\s+design)$/i, 'Menu Design'],
    ];
    for (const [rx, cat] of catMap) {
      if (rx.test(q.trim())) {
        patch.category = cat;
        changes.push(`category → **${cat}**`);
        break;
      }
    }

    if (changes.length === 0) return false;

    const updated = { ...cur, ...patch };
    onUpdateDrafts([updated]);
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    onAppendLog([
      {
        id: `${Date.now()}-a`,
        role: 'assistant',
        text: `Updated (${changes.join(' · ')}): **${updated.client_name || 'Pick client'}** · **${updated.title}** · ${updated.editor_name || 'Unassigned'} (pay ${formatINR(updated.editor_cost || 0)}) · ${updated.amount != null ? formatINR(updated.amount) : 'Rate Pending'}. Say \`save\` to confirm.`,
        timestamp: nowTime,
        mode: 'jarvis',
      },
      {
        id: `${Date.now()}-u`,
        role: 'user',
        text: q,
        timestamp: nowTime,
      },
    ]);
    return true;
  };

  const handleSend = async (textOverride?: string, forceDraft = false) => {
    const q = (textOverride ?? prompt).trim();
    if (!q) return;
    setSavedBanner(null);
    setShowQuickMenu(false);
    if (!textOverride) setPrompt('');

    if (pendingDrafts.length > 0) {
      if (/^(?:yes|yeah|yep|confirm|save(?:\s+it)?|do\s+it|proceed|ok|okay|done)$/i.test(q)) {
        await handleConfirmAll();
        return;
      }
      if (/^(?:no|nope|cancel|discard|nevermind|stop|clear)$/i.test(q)) {
        onClearDrafts();
        onNotify('Discarded draft');
        return;
      }
      if (tryRefinePendingOrderDraft(q)) return;
    }

    const shouldAuto = !forceDraft && !draftOnly && autoRun;
    await onRunCommand(q, { autoExecute: shouldAuto });
  };

  const splitPackageDraft = (idx: number) => {
    const d = pendingDrafts[idx];
    if (!d || d.type !== 'order' || !d.quantity || d.quantity <= 1) return;
    const count = Math.min(50, Number(d.quantity));
    const perAmount = d.amount != null ? Math.round((Number(d.amount) / count) * 100) / 100 : null;
    const perCost = d.editor_cost ? Math.round((Number(d.editor_cost) / count) * 100) / 100 : 0;
    const baseLabel = d.category || 'Deliverable';
    const expanded = Array.from({ length: count }, (_, i) => ({
      ...d,
      title: `${baseLabel} #${i + 1}`,
      quantity: 1,
      unit_rate: null,
      amount: perAmount,
      editor_cost: perCost,
      billing_type: 'one_off',
      auto_filled_fields: [],
    }));
    onUpdateDrafts((prev) => [...prev.slice(0, idx), ...expanded, ...prev.slice(idx + 1)]);
    onNotify(`Split into ${count} orders`);
  };

  const updateDraft = (idx: number, patch: any) => {
    onUpdateDrafts((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  };

  const removeDraft = (idx: number) => {
    onUpdateDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const hasSheetLinked = Boolean(snapshot.settings.sheets_spreadsheet_url);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Minimal header strip */}
      <div className="relative z-10 mx-auto flex w-full max-w-2xl shrink-0 items-center justify-between gap-2 pb-2 pt-1">
        <div className="flex items-center gap-2.5">
          <img
            src="/logo.png"
            alt="SYN Studio"
            className="h-5 w-5 object-contain"
          />
          <span className="text-[15px] font-medium tracking-[-0.015em] text-[#f2efe9]">
            Jarvis
          </span>
          {hasSheetLinked && (
            <span
              title={`Linked to Syntra - ${snapshot.settings.sheets_sync_year || '2027'}`}
              className="hidden items-center gap-1.5 rounded-full glass-card px-2.5 py-0.5 text-[11px] text-[#a8a196] sm:inline-flex"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#3eb47b]" />
              {snapshot.settings.sheets_sync_year || '2027'} sheet linked
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSetAutoRun(!autoRun)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition ${
              autoRun
                ? 'border-[#e5ad43]/35 bg-[#e5ad43]/10 text-[#e5ad43]'
                : 'border-white/[0.08] bg-white/[0.045] backdrop-blur-xl text-[#a8a196] hover:text-[#f2efe9]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${autoRun ? 'bg-[#e5ad43]' : 'bg-[#78726a]'}`}
            />
            <span>Auto-save</span>
          </button>

          {chronologicalLog.length > 0 && (
            <button
              type="button"
              onClick={onClearLog}
              aria-label="New chat"
              title="Clear thread"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full glass-card text-[#a8a196] hover:bg-white/[0.08] hover:text-[#f2efe9]"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      {/* Saved Toast Banner */}
      {savedBanner && (
        <div className="relative z-10 mx-auto mb-2 flex w-full max-w-2xl shrink-0 items-center justify-between rounded-2xl border border-[#43c68a]/30 bg-[#43c68a]/12 px-4 py-2 text-[12px] text-[#dff7ea] backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <Check className="h-3.5 w-3.5 text-[#4cc38a]" strokeWidth={2.2} />
            <span>{savedBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSavedBanner(null)}
            className="text-[#8fb9a2] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Scrollable Stage — Hero Orb OR Conversation Thread */}
      <div className="no-scrollbar relative z-10 min-h-0 flex-1 overflow-y-auto px-0.5 py-2">
        <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col">
          {!hasConversation ? (
            /* ---- Clean executive empty state ---- */
            <div className="flex flex-1 flex-col items-center justify-center gap-5 py-4 text-center sm:gap-6">
              <button
                type="button"
                onClick={() => inputRef.current?.focus()}
                aria-label="Focus Jarvis input"
                className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/[0.09] bg-white/[0.045] backdrop-blur-xl hover:border-white/[0.16] focus:outline-none sm:h-18 sm:w-18"
              >
                <img src="/logo.png" alt="SYN Studio" className="h-9 w-9 object-contain sm:h-10 sm:w-10" />
              </button>

              <div className="space-y-1.5 px-4">
                <h1 className="text-[24px] font-medium leading-tight tracking-[-0.025em] text-[#f2efe9] sm:text-[30px]">
                  What can I help with?
                </h1>
                <p className="mx-auto max-w-xl text-[13px] leading-relaxed text-[#78726a] sm:text-[14px]">
                  Orders, exact editor pay, dues &amp; Syntra&nbsp;-&nbsp;{snapshot.settings.sheets_sync_year || '2027'}
                </p>
              </div>

              {/* Minimal typographic action pills — swipeable on phone, single row on desktop */}
              <div className="no-scrollbar flex w-full max-w-2xl items-center justify-start gap-2 overflow-x-auto px-2 sm:flex-wrap sm:justify-center">
                {HERO_PILLS.map((pill) => (
                  <button
                    key={pill.label}
                    type="button"
                    onClick={() => handleSend(pill.prompt)}
                    className="inline-flex h-9 shrink-0 items-center rounded-full glass-card px-4 text-[13px] font-normal text-[#d8d1c5] hover:border-white/[0.18] hover:bg-white/[0.08] hover:text-white active:scale-[0.98]"
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* ---- Conversation Thread ---- */
            <div className="flex flex-1 flex-col gap-3.5 pb-3">
              {chronologicalLog.map((item) =>
                item.role === 'user' ? (
                  <div key={item.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-[20px] rounded-br-[6px] border border-white/[0.14] bg-white/[0.09] px-4 py-2.5 text-[14px] leading-snug text-[#f5f3ef] shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-xl sm:max-w-[74%]">
                      <div className="whitespace-pre-line">{item.text}</div>
                    </div>
                  </div>
                ) : (
                  <div key={item.id} className="flex items-start gap-2.5">
                    <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md glass-card">
                      <img src="/logo.png" alt="" className="h-3.5 w-3.5 object-contain" />
                    </div>
                    <div className="min-w-0 max-w-[88%] rounded-[20px] rounded-tl-[6px] glass-card px-4 py-3 text-[14px] leading-relaxed text-[#f2efe9] sm:max-w-[82%]">
                      <div className="whitespace-pre-line">{renderFormattedText(item.text)}</div>

                      {item.actions && item.actions.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {item.actions.map((act, idx) =>
                            act.type === 'whatsapp_reminder' ? (
                              <React.Fragment key={idx}>
                                <a
                                  href={act.waUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#3eb47b]/30 bg-[#3eb47b]/10 px-3 text-[12px] font-medium text-[#5ad098] hover:bg-[#3eb47b]/18"
                                >
                                  <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                                  WhatsApp {act.client_name}
                                </a>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(act.message);
                                    onNotify('Copied reminder text');
                                  }}
                                  className="inline-flex h-8 items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.08] px-3 text-[12px] text-[#a8a196] hover:text-white"
                                >
                                  <Copy className="h-3 w-3" strokeWidth={1.5} />
                                  Copy
                                </button>
                              </React.Fragment>
                            ) : act.type === 'open_sheet' ? (
                              <a
                                key={idx}
                                href={
                                  act.url ||
                                  snapshot.settings.sheets_spreadsheet_url ||
                                  'https://docs.google.com/spreadsheets/d/1j4EvYPNuIJclRkiN75GtOdu-ARrEI--FPZZSZiC91Ug/edit'
                                }
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#3eb47b]/30 bg-[#3eb47b]/10 px-3 text-[12px] font-medium text-[#5ad098] hover:bg-[#3eb47b]/18"
                              >
                                <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                                {formatActionChipLabel(act)}
                              </a>
                            ) : (
                              <span
                                key={idx}
                                className="inline-flex h-7 items-center gap-1 rounded-full border border-[#3eb47b]/25 bg-[#3eb47b]/10 px-2.5 text-[11px] font-medium text-[#5ad098]"
                              >
                                <Check className="h-3 w-3" strokeWidth={1.75} />
                                {formatActionChipLabel(act)}
                              </span>
                            )
                          )}
                        </div>
                      )}

                      <div className="mt-1.5 flex items-center gap-2 text-[10.5px] text-[#7f776c]">
                        {item.autoExecuted && (
                          <span className="inline-flex items-center gap-1 text-[#6dd8a4]">
                            <Check className="h-2.5 w-2.5" strokeWidth={2.5} />
                            Saved
                          </span>
                        )}
                        <span className="tabular-nums">{item.timestamp}</span>
                      </div>
                    </div>
                  </div>
                )
              )}

              {/* Pending Confirmation Draft Sheet */}
              {pendingDrafts.length > 0 && (
                <div className="siri-glass space-y-3.5 rounded-[24px] p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[14px] font-medium text-[#faf6ee]">
                        Confirm {pendingDrafts.length === 1 ? 'draft' : `${pendingDrafts.length} drafts`}
                      </div>
                      {lastResponse?.warnings && lastResponse.warnings.length > 0 && (
                        <div className="mt-0.5 text-[12px] text-[#f6c356]">
                          {lastResponse.warnings[0]}
                        </div>
                      )}
                    </div>
                    <span className="hidden rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-[#a39a8e] sm:inline">
                      Reply &quot;ayan 300&quot; or &quot;save&quot;
                    </span>
                  </div>

                  <div className="space-y-3">
                    {pendingDrafts.map((d, idx) => (
                      <div
                        key={idx}
                        className="space-y-3 rounded-2xl border border-white/[0.09] bg-black/28 p-3.5 text-xs backdrop-blur-md"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                                d.type === 'order_delete'
                                  ? 'bg-[#e5484d]/15 text-[#ff8a8e]'
                                  : 'bg-[#f0b443]/15 text-[#f6c866]'
                              }`}
                            >
                              {d.type.replace('_', ' ')}
                            </span>
                            {d.type === 'order' && d.quantity > 1 && d.amount > 0 && (
                              <span className="rounded-full bg-[#4cc38a]/12 px-2.5 py-0.5 font-mono text-[11px] text-[#6dd8a4]">
                                {d.quantity} × {formatINR(d.unit_rate || d.amount / d.quantity)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {d.type === 'order' && d.quantity > 1 && (
                              <button
                                type="button"
                                onClick={() => splitPackageDraft(idx)}
                                className="inline-flex h-7 items-center rounded-full border border-white/[0.08] bg-white/[0.08] px-2.5 text-[11px] text-[#e8e1d5] hover:bg-[#28241f]"
                              >
                                Split {d.quantity}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeDraft(idx)}
                              aria-label="Remove draft"
                              className="flex h-7 w-7 items-center justify-center rounded-full text-[#8a8278] hover:bg-[#e5484d]/15 hover:text-[#ff8a8e]"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          </div>
                        </div>

                        {d.type === 'order' && (
                          <div className="space-y-2.5">
                            {!d.client_id && snapshot.clients.length > 0 && (
                              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]">
                                {snapshot.clients.slice(0, 8).map((c) => (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => updateDraft(idx, { client_id: c.id, client_name: c.name })}
                                    className="shrink-0 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[#c7beb2] hover:border-[#f0b443]/40 hover:text-white"
                                  >
                                    {c.name}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                              <div>
                                <label className={labelCls}>Client</label>
                                <input
                                  list="ai-clients-list"
                                  value={d.client_name || ''}
                                  onChange={(e) => {
                                    const found = snapshot.clients.find(
                                      (c) => c.name.toLowerCase() === e.target.value.toLowerCase()
                                    );
                                    updateDraft(idx, {
                                      client_name: e.target.value,
                                      client_id: found?.id ?? null,
                                    });
                                  }}
                                  className={inputCls}
                                />
                                <datalist id="ai-clients-list">
                                  {snapshot.clients.map((c) => (
                                    <option key={c.id} value={c.name} />
                                  ))}
                                </datalist>
                              </div>

                              <div className="sm:col-span-2">
                                <label className={labelCls}>Title / deliverable</label>
                                <input
                                  value={d.title || ''}
                                  onChange={(e) => updateDraft(idx, { title: e.target.value })}
                                  className={inputCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>Category</label>
                                <select
                                  value={d.category || 'Shorts'}
                                  onChange={(e) => updateDraft(idx, { category: e.target.value })}
                                  className={inputCls}
                                >
                                  {ORDER_CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className={labelCls}>Client price (₹)</label>
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  placeholder="Rate pending"
                                  value={d.amount ?? ''}
                                  onChange={(e) =>
                                    updateDraft(idx, {
                                      amount: e.target.value === '' ? null : Number(e.target.value),
                                    })
                                  }
                                  className={inputCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>Editor &amp; exact pay (₹)</label>
                                <div className="flex gap-1.5">
                                  <select
                                    value={d.editor_id ?? ''}
                                    onChange={(e) => {
                                      const ed = snapshot.editors.find(
                                        (x) => x.id === Number(e.target.value)
                                      );
                                      updateDraft(idx, {
                                        editor_id: ed?.id ?? null,
                                        editor_name: ed?.name ?? '',
                                        editor_cost: ed?.is_self ? 0 : d.editor_cost,
                                      });
                                    }}
                                    className={`${inputCls} w-3/5 px-2`}
                                  >
                                    <option value="">Unassigned</option>
                                    {snapshot.editors.map((ed) => (
                                      <option key={ed.id} value={ed.id}>
                                        {ed.name}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="number"
                                    inputMode="decimal"
                                    placeholder="0"
                                    value={d.editor_cost ?? 0}
                                    onChange={(e) =>
                                      updateDraft(idx, { editor_cost: Number(e.target.value || 0) })
                                    }
                                    className={`${inputCls} w-2/5 px-2.5`}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {d.type === 'client_payment' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                            <div>
                              <label className={labelCls}>Client</label>
                              <select
                                value={d.client_id ?? ''}
                                onChange={(e) => {
                                  const cl = snapshot.clients.find(
                                    (c) => c.id === Number(e.target.value)
                                  );
                                  updateDraft(idx, {
                                    client_id: cl?.id ?? null,
                                    client_name: cl?.name ?? '',
                                  });
                                }}
                                className={inputCls}
                              >
                                <option value="">Select client</option>
                                {snapshot.clients.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name} ({formatINR(c.outstanding_due)})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className={labelCls}>Amount (₹)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                value={d.amount || 0}
                                onChange={(e) => updateDraft(idx, { amount: Number(e.target.value) })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Date</label>
                              <input
                                type="date"
                                value={d.payment_date || todayIso()}
                                onChange={(e) => updateDraft(idx, { payment_date: e.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Method</label>
                              <select
                                value={d.method || 'UPI'}
                                onChange={(e) => updateDraft(idx, { method: e.target.value })}
                                className={inputCls}
                              >
                                <option value="UPI">UPI</option>
                                <option value="Bank Transfer">Bank transfer</option>
                                <option value="Cash">Cash</option>
                                <option value="Card">Card</option>
                              </select>
                            </div>
                          </div>
                        )}

                        {d.type === 'editor_payout' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                            <div>
                              <label className={labelCls}>Editor</label>
                              <select
                                value={d.editor_id ?? ''}
                                onChange={(e) => {
                                  const ed = snapshot.editors.find((x) => x.id === Number(e.target.value));
                                  updateDraft(idx, {
                                    editor_id: ed?.id ?? null,
                                    editor_name: ed?.name ?? '',
                                  });
                                }}
                                className={inputCls}
                              >
                                <option value="">Select editor</option>
                                {snapshot.editors.map((ed) => (
                                  <option key={ed.id} value={ed.id}>
                                    {ed.name} ({formatINR(ed.payout_due)})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className={labelCls}>Amount (₹)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                value={d.amount || 0}
                                onChange={(e) => updateDraft(idx, { amount: Number(e.target.value) })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Date</label>
                              <input
                                type="date"
                                value={d.payout_date || todayIso()}
                                onChange={(e) => updateDraft(idx, { payout_date: e.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Method</label>
                              <select
                                value={d.method || 'UPI'}
                                onChange={(e) => updateDraft(idx, { method: e.target.value })}
                                className={inputCls}
                              >
                                <option value="UPI">UPI</option>
                                <option value="Bank Transfer">Bank transfer</option>
                                <option value="Cash">Cash</option>
                              </select>
                            </div>
                          </div>
                        )}

                        {d.type === 'expense' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <input
                              value={d.description || ''}
                              onChange={(e) => updateDraft(idx, { description: e.target.value })}
                              className={`${inputCls} sm:col-span-2`}
                            />
                            <input
                              type="number"
                              inputMode="decimal"
                              value={d.amount || 0}
                              onChange={(e) => updateDraft(idx, { amount: Number(e.target.value) })}
                              className={inputCls}
                            />
                          </div>
                        )}

                        {d.type === 'order_update' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                            <div className="flex items-center font-mono text-[13px] text-[#faf6ee]">
                              {d.order_code} · {d.client_name}
                            </div>
                            <select
                              value={d.patch?.production_status || ''}
                              onChange={(e) =>
                                updateDraft(idx, {
                                  patch: { ...d.patch, production_status: e.target.value || undefined },
                                })
                              }
                              className={inputCls}
                            >
                              <option value="">Keep stage</option>
                              {PRODUCTION_STAGES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              inputMode="decimal"
                              placeholder="Client ₹"
                              value={d.patch?.amount ?? ''}
                              onChange={(e) =>
                                updateDraft(idx, {
                                  patch: {
                                    ...d.patch,
                                    amount: e.target.value ? Number(e.target.value) : undefined,
                                  },
                                })
                              }
                              className={inputCls}
                            />
                            <input
                              type="number"
                              inputMode="decimal"
                              placeholder="Editor pay ₹"
                              value={d.patch?.editor_cost ?? ''}
                              onChange={(e) =>
                                updateDraft(idx, {
                                  patch: {
                                    ...d.patch,
                                    editor_cost:
                                      e.target.value !== '' ? Number(e.target.value) : undefined,
                                  },
                                })
                              }
                              className={inputCls}
                            />
                          </div>
                        )}

                        {d.type === 'order_delete' && (
                          <div className="space-y-2 text-[13px] text-[#f3efe8]">
                            <div>
                              Delete <span className="font-mono text-[#ff8a8e]">{d.order_code}</span> ({d.client_name} · {d.title})
                            </div>
                            {d.has_allocations && (
                              <label className="flex items-center gap-2 text-xs text-[#b5aea3]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(d.removeExclusivePayments)}
                                  onChange={(e) =>
                                    updateDraft(idx, { removeExclusivePayments: e.target.checked })
                                  }
                                  className="accent-[#e5484d]"
                                />
                                Also remove payments linked strictly to {d.order_code}
                              </label>
                            )}
                          </div>
                        )}

                        {d.type === 'client' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <div>
                              <label className={labelCls}>Client name</label>
                              <input
                                value={d.name || ''}
                                onChange={(e) => updateDraft(idx, { name: e.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Shorts rate (₹)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                placeholder="Optional"
                                value={d.default_rate_shorts ?? ''}
                                onChange={(e) =>
                                  updateDraft(idx, {
                                    default_rate_shorts: e.target.value ? Number(e.target.value) : null,
                                  })
                                }
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Video rate (₹)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                placeholder="Optional"
                                value={d.default_rate_video ?? ''}
                                onChange={(e) =>
                                  updateDraft(idx, {
                                    default_rate_video: e.target.value ? Number(e.target.value) : null,
                                  })
                                }
                                className={inputCls}
                              />
                            </div>
                          </div>
                        )}

                        {d.type === 'editor' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                            <div>
                              <label className={labelCls}>Editor name</label>
                              <input
                                value={d.name || ''}
                                onChange={(e) => updateDraft(idx, { name: e.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Specialty</label>
                              <input
                                value={d.specialty || ''}
                                onChange={(e) => updateDraft(idx, { specialty: e.target.value })}
                                className={inputCls}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Shorts pay (₹)</label>
                              <input
                                type="number"
                                inputMode="decimal"
                                placeholder="Optional"
                                value={d.default_rate_shorts ?? ''}
                                onChange={(e) =>
                                  updateDraft(idx, {
                                    default_rate_shorts: e.target.value ? Number(e.target.value) : null,
                                  })
                                }
                                className={inputCls}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 pt-0.5 sm:justify-end">
                    <button
                      type="button"
                      onClick={onClearDrafts}
                      className="h-11 flex-1 rounded-full border border-white/10 bg-white/[0.05] px-4 text-[13px] font-medium text-[#e8e1d5] hover:bg-white/[0.1] sm:h-9 sm:flex-none"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleConfirmAll}
                      className="studio-gold-btn inline-flex h-11 flex-[2] items-center justify-center gap-1.5 rounded-full px-5 text-[13.5px] font-semibold active:scale-[0.98] disabled:opacity-60 sm:h-9 sm:flex-none"
                    >
                      <Check className="h-4 w-4" strokeWidth={2.2} />
                      {saving ? 'Saving…' : 'Confirm & Save'}
                    </button>
                  </div>
                </div>
              )}

              {/* Quiet thinking indicator */}
              {busy && (
                <div className="flex items-center gap-2.5">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md glass-card">
                    <img src="/logo.png" alt="" className="h-3.5 w-3.5 object-contain" />
                  </div>
                  <div className="inline-flex items-center gap-2.5 rounded-full glass-card px-3.5 py-2 text-[13px] text-[#a8a196]">
                    <span className="siri-wave flex h-3 items-center gap-[3px]">
                      <span className="h-2.5" />
                      <span className="h-3" />
                      <span className="h-2" />
                    </span>
                    <span>Processing…</span>
                  </div>
                </div>
              )}

              <div ref={threadEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Clean docked pill composer */}
      <div className="relative z-20 mx-auto w-full max-w-2xl shrink-0 pt-1">
        {/* Quick Prompts Popover Sheet (floats cleanly above composer with zero layout shift) */}
        {showQuickMenu && (
          <div className="absolute inset-x-0 bottom-full z-30 mb-2.5">
            <div className="glass-modal rounded-3xl p-3.5 shadow-xl">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
                  {QUICK_MENU.map((g, idx) => (
                    <button
                      key={g.label}
                      type="button"
                      onClick={() => setActiveMenuTab(idx)}
                      className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                        activeMenuTab === idx
                          ? 'bg-[#f0b443]/18 text-[#f6c866]'
                          : 'text-[#9b9287] hover:text-[#f3efe8]'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowQuickMenu(false)}
                  aria-label="Close shortcuts"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[#9b9287] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {QUICK_MENU[activeMenuTab].items.map((item) => (
                  <button
                    key={item.command}
                    type="button"
                    onClick={() => handleSend(item.command)}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-3.5 py-2.5 text-left transition hover:border-[#f0b443]/30 hover:bg-white/[0.06] active:scale-[0.98]"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#f5efe4]">{item.title}</div>
                      <div className="truncate text-[11.5px] text-[#8d8478]">{item.command}</div>
                    </div>
                    <ArrowUp className="h-3.5 w-3.5 shrink-0 rotate-45 text-[#f0b443]/70" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        <div className="siri-composer flex items-end gap-2 rounded-[28px] p-1.5 pl-2">
          <button
            type="button"
            onClick={() => setShowQuickMenu((v) => !v)}
            aria-label="Quick commands"
            title="Quick commands"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
              showQuickMenu
                ? 'bg-[#f0b443]/20 text-[#f6c866]'
                : 'bg-white/[0.06] text-[#c7beb2] hover:bg-white/[0.11] hover:text-white'
            }`}
          >
            {showQuickMenu ? <X className="h-4 w-4" strokeWidth={2} /> : <Plus className="h-4 w-4" strokeWidth={2} />}
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSend(undefined, false);
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend(undefined, false);
              }
            }}
            placeholder="Ask Jarvis…"
            className="max-h-[120px] min-h-[36px] flex-1 resize-none bg-transparent py-[7px] text-[16px] leading-[1.35] text-[#faf6ee] placeholder-[#8b8277] focus:outline-none sm:text-[15px]"
          />

          <button
            type="button"
            onClick={() => setDraftOnly((v) => !v)}
            title={draftOnly ? 'Draft mode on (review before saving)' : 'Tap to preview before saving'}
            aria-label="Toggle draft preview mode"
            className={`inline-flex h-8 shrink-0 items-center rounded-full border px-2.5 text-[11.5px] font-medium transition active:scale-95 ${
              draftOnly
                ? 'border-[#e5ad43]/40 bg-[#e5ad43]/12 text-[#e5ad43]'
                : 'border-white/[0.08] bg-transparent text-[#8d867b] hover:border-white/[0.16] hover:text-[#f2efe9]'
            }`}
          >
            Draft
          </button>

          <button
            type="button"
            disabled={busy || !prompt.trim()}
            onClick={() => handleSend(undefined, false)}
            aria-label="Send message"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:cursor-not-allowed ${
              prompt.trim() && !busy
                ? 'studio-gold-btn text-[#14100a]'
                : 'bg-white/[0.07] text-[#6d665d]'
            }`}
          >
            <ArrowUp className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <p className="mt-2 hidden text-center text-[11px] text-[#847e74] sm:block">
          Exact pricing only · Try &ldquo;shilpa launch reel 1000 aryan 450&rdquo; or &ldquo;SYN0001 ayan 500&rdquo;
        </p>
      </div>
    </div>
  );
};
