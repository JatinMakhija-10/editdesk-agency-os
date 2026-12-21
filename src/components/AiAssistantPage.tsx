import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Layers,
  RotateCcw,
  Send,
  Sparkles,
  Terminal,
  Trash2,
  Zap,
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

const PROMPT_GROUPS: { group: string; items: string[] }[] = [
  {
    group: 'Quick Orders (Keywords)',
    items: [
      'shilpa morning routine rohan 600',
      'bloom care skincare reel',
      'zara | product launch video | kabir | 2k',
      'shilpa reel hair care 800 unassigned',
    ],
  },
  {
    group: 'Find & Check',
    items: [
      'brief me',
      'orders by shilpa',
      'unassigned orders',
      'who owes me money?',
    ],
  },
  {
    group: 'Update & Payments',
    items: [
      'mark last order delivered',
      'bloom care sent 5k',
      'paid rohan 1750',
      'remind bloom care',
    ],
  },
  {
    group: 'App Control',
    items: [
      'show unpaid orders',
      'open board',
      'open finances',
      'what can you do?',
    ],
  },
];

function formatActionChipLabel(act: AgentAction): string {
  if (act.label) return act.label;
  switch (act.type) {
    case 'navigate':
      return `Opened ${act.tab}`;
    case 'open_modal':
      return `Modal · ${act.modal.replace('_', ' ')}`;
    case 'whatsapp_reminder':
      return `WhatsApp · ${act.client_name}`;
    case 'export_data':
      return `Exported ${act.format.toUpperCase()}`;
    case 'sync_cloud':
      return 'Synced to cloud';
    default:
      return 'Action run';
  }
}

function renderFormattedText(text: string): React.ReactNode {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-medium text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="rounded bg-[#24201b] px-1.5 py-0.5 font-mono text-[12px] text-[#f0b443]">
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
  const [activePresetGroup, setActivePresetGroup] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialPrompt.trim()) {
      setPrompt(initialPrompt);
    }
  }, [initialPrompt]);

  useEffect(() => {
    if (focusNonce > 0) {
      inputRef.current?.focus();
    }
  }, [focusNonce]);

  const chronologicalLog = useMemo(() => [...sessionLog].reverse(), [sessionLog]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chronologicalLog.length, pendingDrafts.length, busy]);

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
            notes: d.notes || 'Added via JARVIS chat',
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
            notes: d.notes || 'Added via JARVIS chat',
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
          ? `Deleted ${deletedCount} order(s) from ledger`
          : orderDrafts.length > 0 && latestCode
          ? `Saved ${orderDrafts.length} order(s) — latest code ${latestCode}`
          : `Executed ${savedCount} action(s) on ledger`;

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

    if (/\b(unassigned|no\s+editor|without\s+editor)\b/i.test(lower)) {
      patch.editor_id = null;
      patch.editor_name = '';
      patch.editor_cost = 0;
      changes.push('editor → **Unassigned**');
    } else {
      const ed = snapshot.editors.find((e) =>
        new RegExp(`\\b${e.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)
      );
      if (ed && !/\b(paid|pay)\b/i.test(lower)) {
        patch.editor_id = ed.id;
        patch.editor_name = ed.name;
        if (ed.is_self) patch.editor_cost = 0;
        changes.push(`editor → **${ed.name}**`);
      }
    }

    if (/\b(?:editor\s+cost|cost|fee)\s*(?:is|=|:)?\s*(?:₹|rs\.?)?\s*[\d,]+/i.test(lower)) {
      const n = parseQuickNumber(q);
      if (n !== null) {
        patch.editor_cost = n;
        changes.push(`editor cost → **${formatINR(n)}**`);
      }
    } else if (/^(?:assign(?:ed)?\s*(?:to\s*)?)?[a-z\s]*?(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d+)?\s*k?$/i.test(lower) && !titleMatch && !clientMatch) {
      const numMatch = q.match(/(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?/i);
      if (numMatch) {
        const val = parseQuickNumber(numMatch[0]);
        if (val !== null) {
          patch.amount = val;
          changes.push(`price → **${formatINR(val)}**`);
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
        text: `Updated draft (${changes.join(' · ')}): **${updated.client_name || 'Select client'}** · **${updated.title}** · ${updated.editor_name || 'Unassigned'} · ${updated.amount != null ? formatINR(updated.amount) : 'Rate Pending'}. Type \`save\` to confirm.`,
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

  const handleSend = async (textOverride?: string, autoExecute = false) => {
    const q = (textOverride ?? prompt).trim();
    if (!q) return;
    setSavedBanner(null);
    if (!textOverride) setPrompt('');

    if (pendingDrafts.length > 0) {
      if (/^(?:yes|yeah|yep|confirm|save(?:\s+it)?|do\s+it|proceed|ok|okay|done)$/i.test(q)) {
        await handleConfirmAll();
        return;
      }
      if (/^(?:no|nope|cancel|discard|nevermind|stop|clear)$/i.test(q)) {
        onClearDrafts();
        onNotify('Discarded pending drafts');
        return;
      }
      if (tryRefinePendingOrderDraft(q)) {
        return;
      }
    }

    await onRunCommand(q, { autoExecute });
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
    onNotify(`Split into ${count} individual ${baseLabel} orders`);
  };

  const updateDraft = (idx: number, patch: any) => {
    onUpdateDrafts((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  };

  const removeDraft = (idx: number) => {
    onUpdateDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="flex flex-col gap-4 pb-8">
      {/* JARVIS Chat Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.png"
              alt="SYN Studio"
              className="h-7 w-7 object-contain drop-shadow-[0_2px_8px_rgba(240,180,67,0.3)]"
            />
            <h1 className="text-[28px] font-normal leading-[1.15] tracking-[-0.02em] text-[#f3efe8]">
              JARVIS
            </h1>
            <span className="rounded-md border border-[#f0b443]/25 bg-[#1b1814] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#f0b443]">
              Chat &amp; Shorthand
            </span>
          </div>
          <p className="mt-1.5 text-[13px] text-[#8a8278]">
            Type short keyword orders like <span className="font-mono text-[#b5aea3]">shilpa morning routine rohan 600</span> or <span className="font-mono text-[#b5aea3]">bloom | skincare | unassigned</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleSend('Brief me', true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-xs text-[#f3efe8] hover:bg-[#24201b] disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#f0b443]" strokeWidth={1.6} />
            Brief me
          </button>

          <button
            type="button"
            onClick={() => onSetAutoRun(!autoRun)}
            title="When enabled, complete orders and commands save immediately"
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs ${
              autoRun
                ? 'border-[#f0b443]/30 bg-[#f0b443]/10 text-[#f3efe8]'
                : 'border-[#ededed]/[0.08] bg-[#1a1714] text-[#8a8278]'
            }`}
          >
            <Zap
              className={`h-3.5 w-3.5 ${autoRun ? 'text-[#f0b443]' : 'text-[#8a8278]'}`}
              strokeWidth={1.6}
            />
            <span>Auto-save {autoRun ? 'on' : 'off'}</span>
          </button>

          <span className="rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 py-1.5 font-mono text-[11px] text-[#b5aea3]">
            {snapshot.settings.ready_providers &&
            snapshot.settings.ready_providers.length > 0 &&
            snapshot.settings.ai_provider !== 'offline'
              ? `${snapshot.settings.ai_provider} · ${snapshot.settings.ready_providers.join(' + ')}`
              : 'Offline Jarvis'}
          </span>
        </div>
      </div>

      {/* Confirmation Banner */}
      {savedBanner && (
        <div className="flex items-center justify-between rounded-xl border border-[#4cc38a]/25 bg-[#1a1714] px-4 py-2.5 text-xs text-[#f3efe8]">
          <div className="flex items-center gap-2">
            <Check className="h-4 w-4 text-[#4cc38a]" strokeWidth={1.5} />
            <span>{savedBanner}</span>
          </div>
          <button onClick={() => setSavedBanner(null)} className="text-[#8a8278] hover:text-[#f3efe8]">
            Dismiss
          </button>
        </div>
      )}

      {/* Chronological Conversation Thread */}
      <div className="studio-card flex min-h-[300px] max-h-[52vh] flex-col overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-[#ededed]/[0.06] px-4 py-2.5">
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#8a8278]">
            <span>SESSION THREAD</span>
            {chronologicalLog.length > 0 && (
              <span className="rounded bg-[#24201b] px-1.5 py-0.5 text-[#b5aea3]">
                {chronologicalLog.length}
              </span>
            )}
          </div>
          {chronologicalLog.length > 0 && (
            <button
              type="button"
              onClick={onClearLog}
              className="inline-flex items-center gap-1 text-xs text-[#8a8278] hover:text-[#f3efe8]"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
              Clear thread
            </button>
          )}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {chronologicalLog.length === 0 ? (
            <div className="flex h-full min-h-[210px] flex-col items-center justify-center gap-3 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#f0b443]/25 bg-[#f0b443]/10">
                <Sparkles className="h-4 w-4 text-[#f0b443]" strokeWidth={1.75} />
              </div>
              <div>
                <div className="text-sm font-medium text-[#f3efe8]">JARVIS Chat ready</div>
                <p className="mt-1 max-w-lg text-xs text-[#8a8278]">
                  Drop short keyword messages like <span className="font-mono text-[#b5aea3]">shilpa skincare reel rohan 600</span> or <span className="font-mono text-[#b5aea3]">bloom | launch video | unassigned</span>. Follow up with <span className="font-mono text-[#b5aea3]">rohan 600</span> or <span className="font-mono text-[#b5aea3]">save</span>.
                </p>
              </div>
              <div className="mt-1 flex flex-wrap justify-center gap-1.5">
                {['brief me', 'orders by shilpa', 'unassigned orders', 'what can you do?'].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleSend(q, autoRun)}
                    className="rounded-lg border border-[#ededed]/[0.08] bg-[#13110f] px-3 py-1.5 text-xs text-[#b5aea3] hover:border-[#f0b443]/40 hover:text-[#f3efe8]"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            chronologicalLog.map((item) =>
              item.role === 'user' ? (
                <div key={item.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-[#ededed]/[0.08] bg-[#24201b] px-3.5 py-2.5 text-[13px] text-[#f3efe8]">
                    <div className="flex items-center justify-end gap-1.5 text-[10px] text-[#8a8278]">
                      <span>You · {item.timestamp}</span>
                    </div>
                    <div className="mt-1 whitespace-pre-line leading-relaxed">{item.text}</div>
                  </div>
                </div>
              ) : (
                <div key={item.id} className="flex justify-start">
                  <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-[#ededed]/[0.08] bg-[#13110f] px-4 py-3 text-xs">
                    <div className="flex items-center justify-between gap-4 text-[10px] text-[#8a8278]">
                      <span className="inline-flex items-center gap-1.5 font-mono uppercase tracking-wider text-[#f0b443]">
                        <Sparkles className="h-3 w-3" strokeWidth={1.75} />
                        JARVIS {item.mode ? `· ${item.mode}` : ''}
                      </span>
                      <span className="font-mono tabular-nums">{item.timestamp}</span>
                    </div>

                    <div className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-[#f3efe8]">
                      {renderFormattedText(item.text)}
                    </div>

                    {item.actions && item.actions.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {item.actions.map((act, idx) =>
                          act.type === 'whatsapp_reminder' ? (
                            <div key={idx} className="flex flex-wrap items-center gap-2">
                              <a
                                href={act.waUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#4cc38a]/15 px-2.5 text-[11px] font-medium text-[#4cc38a] hover:bg-[#4cc38a]/25"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Send WhatsApp to {act.client_name}
                              </a>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard?.writeText(act.message);
                                  onNotify('Copied reminder text');
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#ededed]/[0.08] bg-[#1a1714] px-2 text-[11px] text-[#b5aea3] hover:text-[#f3efe8]"
                              >
                                <Copy className="h-3 w-3" />
                                Copy text
                              </button>
                            </div>
                          ) : (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 rounded-md border border-[#4cc38a]/25 bg-[#4cc38a]/10 px-2 py-0.5 text-[11px] text-[#4cc38a]"
                            >
                              <Check className="h-3 w-3" />
                              {formatActionChipLabel(act)}
                            </span>
                          )
                        )}
                      </div>
                    )}

                    {item.autoExecuted && (
                      <div className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#4cc38a]">
                        <Check className="h-3 w-3" />
                        Saved to ledger
                      </div>
                    )}
                  </div>
                </div>
              )
            )
          )}

          {busy && (
            <div className="flex justify-start">
              <div className="inline-flex items-center gap-2 rounded-xl border border-[#ededed]/[0.08] bg-[#13110f] px-3.5 py-2 text-xs text-[#b5aea3]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f0b443]" />
                JARVIS processing…
              </div>
            </div>
          )}
          <div ref={threadEndRef} />
        </div>
      </div>

      {/* Pending Confirmation Drafts */}
      {pendingDrafts.length > 0 && (
        <div className="studio-card space-y-4 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-medium text-[#f3efe8]">
                Review &amp; confirm ({pendingDrafts.length})
              </div>
              {lastResponse?.warnings && lastResponse.warnings.length > 0 && (
                <div className="mt-1 text-xs text-[#f0b443]">{lastResponse.warnings[0]}</div>
              )}
            </div>
            <span className="font-mono text-[11px] text-[#8a8278]">
              Type e.g. "rohan 600", "unassigned", or "save"
            </span>
          </div>

          <div className="space-y-3">
            {pendingDrafts.map((d, idx) => (
              <div
                key={idx}
                className="space-y-3 rounded-lg border border-[#ededed]/[0.08] bg-[#13110f] p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-mono text-xs ${
                        d.type === 'order_delete' ? 'text-[#e5484d]' : 'text-[#f0b443]'
                      }`}
                    >
                      Draft · {d.type.replace('_', ' ')}
                    </span>
                    {d.type === 'order' && d.quantity > 1 && d.amount > 0 && (
                      <span className="rounded bg-[#24201b] px-2 py-0.5 font-mono text-[11px] text-[#4cc38a]">
                        {d.quantity} units · {formatINR(d.unit_rate || d.amount / d.quantity)}/unit
                      </span>
                    )}
                    {d.type === 'order' &&
                      Array.isArray(d.auto_filled_fields) &&
                      d.auto_filled_fields.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#24201b] px-2 py-0.5 text-[11px] text-[#b5aea3]">
                          <Sparkles className="h-3 w-3 text-[#f0b443]" strokeWidth={1.5} />
                          {d.auto_filled_fields.join(' · ')}
                        </span>
                      )}
                  </div>
                  <div className="flex items-center gap-2">
                    {d.type === 'order' && d.quantity > 1 && (
                      <button
                        type="button"
                        onClick={() => splitPackageDraft(idx)}
                        className="inline-flex h-7 items-center gap-1 rounded border border-[#ededed]/[0.08] bg-[#24201b] px-2 text-[11px] text-[#f3efe8] hover:bg-[#2d2822]"
                      >
                        <Layers className="h-3 w-3 text-[#8a8278]" strokeWidth={1.5} />
                        Split into {d.quantity}
                      </button>
                    )}
                    <button
                      onClick={() => removeDraft(idx)}
                      aria-label="Remove draft"
                      className="text-[#8a8278] hover:text-[#e5484d]"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                {d.type === 'order' && (
                  <div className="space-y-2.5">
                    {!d.client_id && snapshot.clients.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-[#8a8278]">Quick-pick client:</span>
                        {snapshot.clients.slice(0, 8).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => updateDraft(idx, { client_id: c.id, client_name: c.name })}
                            className="rounded border border-[#ededed]/[0.08] bg-[#1a1714] px-2 py-0.5 text-[#b5aea3] hover:border-[#f0b443]/40 hover:text-[#f3efe8]"
                          >
                            {c.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[#b5aea3]">Client</label>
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
                          className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                        />
                        <datalist id="ai-clients-list">
                          {snapshot.clients.map((c) => (
                            <option key={c.id} value={c.name} />
                          ))}
                        </datalist>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[#b5aea3]">Video title / deliverable</label>
                        <input
                          value={d.title || ''}
                          onChange={(e) => updateDraft(idx, { title: e.target.value })}
                          className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block truncate leading-4 text-[#b5aea3]">Category</label>
                        <select
                          value={d.category || 'Shorts'}
                          onChange={(e) => updateDraft(idx, { category: e.target.value })}
                          className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                        >
                          {ORDER_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block truncate leading-4 text-[#b5aea3]">
                          Client price (₹)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="number"
                            placeholder="TBD"
                            value={d.amount ?? ''}
                            onChange={(e) =>
                              updateDraft(idx, {
                                amount: e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                          />
                          {d.suggested_amount && d.amount == null && (
                            <button
                              type="button"
                              onClick={() => updateDraft(idx, { amount: d.suggested_amount })}
                              className="h-9 shrink-0 rounded-lg border border-[#ededed]/[0.08] bg-[#24201b] px-2.5 text-[11px] text-[#f0b443]"
                            >
                              ₹{d.suggested_amount}
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block truncate leading-4 text-[#b5aea3]">
                          Assigned to &amp; fee (₹)
                        </label>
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
                            className="h-9 w-2/3 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2 text-[#f3efe8]"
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
                            value={d.editor_cost ?? 0}
                            onChange={(e) =>
                              updateDraft(idx, { editor_cost: Number(e.target.value || 0) })
                            }
                            className="h-9 w-1/3 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2 text-[#f3efe8]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[#b5aea3]">Production deadline</label>
                        <input
                          type="date"
                          value={d.production_deadline || ''}
                          onChange={(e) =>
                            updateDraft(idx, { production_deadline: e.target.value || null })
                          }
                          className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[#b5aea3]">Payment due date</label>
                        <input
                          type="date"
                          value={d.payment_due_date || ''}
                          onChange={(e) =>
                            updateDraft(idx, { payment_due_date: e.target.value || null })
                          }
                          className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[#b5aea3]">Billing type</label>
                        <select
                          value={d.billing_type || 'one_off'}
                          onChange={(e) => updateDraft(idx, { billing_type: e.target.value })}
                          className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                        >
                          <option value="one_off">Individual order</option>
                          <option value="monthly_package">Package / Retainer</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {d.type === 'client_payment' && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Client</label>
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
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      >
                        <option value="">Select client</option>
                        {snapshot.clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} (Due {formatINR(c.outstanding_due)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Amount (₹)</label>
                      <input
                        type="number"
                        value={d.amount || 0}
                        onChange={(e) => updateDraft(idx, { amount: Number(e.target.value) })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Date</label>
                      <input
                        type="date"
                        value={d.payment_date || todayIso()}
                        onChange={(e) => updateDraft(idx, { payment_date: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Method</label>
                      <select
                        value={d.method || 'UPI'}
                        onChange={(e) => updateDraft(idx, { method: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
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
                      <label className="mb-1 block text-[#b5aea3]">Editor</label>
                      <select
                        value={d.editor_id ?? ''}
                        onChange={(e) => {
                          const ed = snapshot.editors.find((x) => x.id === Number(e.target.value));
                          updateDraft(idx, {
                            editor_id: ed?.id ?? null,
                            editor_name: ed?.name ?? '',
                          });
                        }}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      >
                        <option value="">Select editor</option>
                        {snapshot.editors.map((ed) => (
                          <option key={ed.id} value={ed.id}>
                            {ed.name} (Due {formatINR(ed.payout_due)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Amount (₹)</label>
                      <input
                        type="number"
                        value={d.amount || 0}
                        onChange={(e) => updateDraft(idx, { amount: Number(e.target.value) })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Date</label>
                      <input
                        type="date"
                        value={d.payout_date || todayIso()}
                        onChange={(e) => updateDraft(idx, { payout_date: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Method</label>
                      <select
                        value={d.method || 'UPI'}
                        onChange={(e) => updateDraft(idx, { method: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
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
                      className="h-9 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8] sm:col-span-2"
                    />
                    <input
                      type="number"
                      value={d.amount || 0}
                      onChange={(e) => updateDraft(idx, { amount: Number(e.target.value) })}
                      className="h-9 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                    />
                  </div>
                )}

                {d.type === 'order_update' && (
                  <div className="grid grid-cols-1 gap-2 text-[#f3efe8] sm:grid-cols-3">
                    <div className="flex items-center font-mono">
                      {d.order_code} · {d.client_name}
                    </div>
                    <select
                      value={d.patch?.production_status || ''}
                      onChange={(e) =>
                        updateDraft(idx, {
                          patch: { ...d.patch, production_status: e.target.value || undefined },
                        })
                      }
                      className="h-9 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2 text-[#f3efe8]"
                    >
                      <option value="">Keep current stage</option>
                      {PRODUCTION_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      placeholder="Client amount (₹)"
                      value={d.patch?.amount ?? ''}
                      onChange={(e) =>
                        updateDraft(idx, {
                          patch: {
                            ...d.patch,
                            amount: e.target.value ? Number(e.target.value) : undefined,
                          },
                        })
                      }
                      className="h-9 rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2 text-[#f3efe8]"
                    />
                  </div>
                )}

                {d.type === 'order_delete' && (
                  <div className="space-y-2 text-[#f3efe8]">
                    <div>
                      Delete <span className="font-mono text-[#e5484d]">{d.order_code}</span> ({d.client_name} · {d.title})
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
                        Also delete linked payments/payouts made strictly for {d.order_code}
                      </label>
                    )}
                  </div>
                )}

                {d.type === 'client' && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Client name</label>
                      <input
                        value={d.name || ''}
                        onChange={(e) => updateDraft(idx, { name: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Shorts rate (₹)</label>
                      <input
                        type="number"
                        placeholder="Optional"
                        value={d.default_rate_shorts ?? ''}
                        onChange={(e) =>
                          updateDraft(idx, {
                            default_rate_shorts: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Video edit rate (₹)</label>
                      <input
                        type="number"
                        placeholder="Optional"
                        value={d.default_rate_video ?? ''}
                        onChange={(e) =>
                          updateDraft(idx, {
                            default_rate_video: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                  </div>
                )}

                {d.type === 'editor' && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Editor name</label>
                      <input
                        value={d.name || ''}
                        onChange={(e) => updateDraft(idx, { name: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Specialty</label>
                      <input
                        value={d.specialty || ''}
                        onChange={(e) => updateDraft(idx, { specialty: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#b5aea3]">Shorts payout (₹)</label>
                      <input
                        type="number"
                        placeholder="Optional"
                        value={d.default_rate_shorts ?? ''}
                        onChange={(e) =>
                          updateDraft(idx, {
                            default_rate_shorts: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="h-9 w-full rounded-lg border border-[#ededed]/[0.08] bg-[#1a1714] px-2.5 text-[#f3efe8]"
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={onClearDrafts}
              className="h-9 rounded-lg border border-[#ededed]/[0.08] bg-[#24201b] px-3.5 text-xs text-[#f3efe8]"
            >
              Discard
            </button>
            <button
              disabled={saving}
              onClick={handleConfirmAll}
              className="studio-gold-btn inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold"
            >
              <Check className="h-4 w-4" strokeWidth={2} />
              {saving ? 'Saving' : `Confirm (${pendingDrafts.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Pinned Bottom JARVIS Keyword & Chat Composer */}
      <div className="studio-card rounded-2xl p-4">
        <div className="mb-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {PROMPT_GROUPS.map((g, idx) => (
              <button
                key={g.group}
                type="button"
                onClick={() => setActivePresetGroup(idx)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                  activePresetGroup === idx
                    ? 'bg-[#24201b] text-[#f3efe8]'
                    : 'text-[#8a8278] hover:text-[#f3efe8]'
                }`}
              >
                {g.group}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PROMPT_GROUPS[activePresetGroup].items.map((ex, i) => (
              <button
                key={i}
                type="button"
                onClick={() => handleSend(ex, autoRun)}
                className="rounded-md border border-[#ededed]/[0.06] bg-[#13110f] px-2.5 py-1 text-xs text-[#b5aea3] hover:border-[#f0b443]/30 hover:text-[#f3efe8]"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
          <div className="relative flex-1">
            <textarea
              ref={inputRef}
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSend(undefined, true);
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend(undefined, autoRun);
                }
              }}
              placeholder="Short keywords: 'shilpa morning routine rohan 600' · 'bloom care skincare reel' · 'zara | launch video | unassigned' · 'orders by shilpa'..."
              className="h-full min-h-[56px] w-full rounded-xl border border-[#ededed]/[0.08] bg-[#13110f] px-3.5 py-2.5 text-[13px] text-[#f3efe8] placeholder-[#8a8278] focus:border-[#f0b443]/40 focus:outline-none"
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={busy || !prompt.trim()}
              onClick={() => handleSend(undefined, false)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#ededed]/[0.08] bg-[#24201b] px-3 text-xs font-normal text-[#f3efe8] hover:bg-[#2d2822] disabled:opacity-45"
            >
              <Terminal className="h-3.5 w-3.5 text-[#8a8278]" strokeWidth={1.5} />
              Draft
            </button>
            <button
              type="button"
              disabled={busy || !prompt.trim()}
              onClick={() => handleSend(undefined, true)}
              className="studio-gold-btn inline-flex h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" strokeWidth={2} />
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
