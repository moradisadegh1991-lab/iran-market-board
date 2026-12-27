'use client';
// Transparent Human-in-the-Loop (HITL) Confirm/Cancel Action Card for Multi-Agent AI proposals.
// Executes strictly locally in FinanceProvider / Alerts ONLY after explicit user confirmation, with Undo.

import { useState } from 'react';
import type { HitlActionProposal } from '@/lib/agents/tools';
import { addDays } from '@/lib/finance/calc';
import { newId, type FinanceData } from '@/lib/finance/model';
import { useNotify } from '../NotifyProvider';
import { useFinance } from './FinanceProvider';
import { Money } from './kit';

const BADGE_MAP: Record<HitlActionProposal['riskGuardianStatus'], { label: string; cls: string }> = {
  approved: { label: 'تایید Risk Guardian', cls: 'up' },
  caution: { label: 'احتیاط Risk Guardian', cls: 'muted' },
  vetoed: { label: 'وتوشده توسط Risk Guardian', cls: 'down' },
};

export default function HitlActionCard({
  proposal,
  d,
}: {
  proposal: HitlActionProposal;
  d: FinanceData;
}) {
  const { update, today } = useFinance();
  const { alerts, setAlerts } = useNotify();
  const [state, setState] = useState<'idle' | 'applied' | 'cancelled'>('idle');
  const [undoSnap, setUndoSnap] = useState<FinanceData | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const badge = BADGE_MAP[proposal.riskGuardianStatus];
  const isVetoed = proposal.riskGuardianStatus === 'vetoed';
  const executable = proposal.kind === 'set_budget' || proposal.kind === 'add_goal' || proposal.kind === 'set_price_alert';

  function apply() {
    if (isVetoed || state !== 'idle') return;
    const p = proposal.payload;
    if (proposal.kind === 'set_budget') {
      const catName = String(p.categoryName ?? p.category ?? '').trim();
      const monthlyToman = Number(p.monthlyToman ?? proposal.amountToman ?? 0);
      if (!(monthlyToman > 0)) return setFeedback('مبلغ بودجه نامعتبر است.');
      const cat = d.categories.find((c) => c.kind === 'expense' && (c.name === catName || c.id === String(p.categoryId ?? '')));
      if (!cat) return setFeedback(`دسته «${catName || 'نامشخص'}» در دفتر شما پیدا نشد.`);
      setUndoSnap(structuredClone(d));
      update((dr) => {
        const cur = dr.budgets.find((b) => b.categoryId === cat.id);
        if (cur) cur.monthlyRial = Math.round(monthlyToman * 10);
        else dr.budgets.push({ categoryId: cat.id, monthlyRial: Math.round(monthlyToman * 10) });
      });
      setState('applied');
      setFeedback(`بودجه «${cat.name}» روی ${monthlyToman.toLocaleString('fa-IR')} تومان ثبت شد.`);
      return;
    }

    if (proposal.kind === 'add_goal') {
      const name = String(p.goalName ?? p.name ?? proposal.title).trim().slice(0, 60);
      const targetToman = Number(p.targetToman ?? proposal.amountToman ?? 0);
      const months = Math.max(1, Math.min(240, Math.round(Number(p.months ?? 12))));
      if (!(targetToman > 0)) return setFeedback('مبلغ هدف نامعتبر است.');
      setUndoSnap(structuredClone(d));
      update((dr) => {
        dr.goals.push({
          id: newId('g'),
          name,
          targetRial: Math.round(targetToman * 10),
          savedRial: 0,
          targetDate: addDays(today, months * 30),
          inflationAdjust: true,
        });
      });
      setState('applied');
      setFeedback(`هدف «${name}» به مبلغ ${targetToman.toLocaleString('fa-IR')} تومان ثبت شد.`);
      return;
    }

    if (proposal.kind === 'set_price_alert') {
      const asset = String(p.asset ?? '').trim();
      const dir = p.dir === 'below' ? 'below' : 'above';
      const value = Number(p.value ?? proposal.amountToman ?? 0);
      if (!asset || !(value > 0)) return setFeedback('مشخصات هشدار قیمت کامل نیست.');
      setAlerts([...alerts, { asset: asset as never, dir, value, fired: 0 }]);
      setState('applied');
      setFeedback(`هشدار قیمت برای ${asset} (${dir === 'above' ? 'بالاتر از' : 'پایین‌تر از'} ${value.toLocaleString('fa-IR')}) فعال شد.`);
    }
  }

  function undo() {
    if (!undoSnap) return;
    const prev = undoSnap;
    update((dr) => {
      dr.budgets = prev.budgets;
      dr.goals = prev.goals;
    });
    setUndoSnap(null);
    setState('idle');
    setFeedback('تغییر بازگردانی (Undo) شد.');
  }

  return (
    <div
      className={`fin-stat${isVetoed ? ' overdue' : ''}`}
      style={{
        display: 'grid',
        gap: 8,
        padding: 12,
        marginTop: 10,
        borderRadius: 12,
        border: '1px solid var(--line)',
      }}
      data-testid="hitl-action-card"
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13.5 }}>{proposal.title}</strong>
        <span className={badge.cls} style={{ fontSize: 11.5, fontWeight: 700 }}>
          {badge.label}
        </span>
      </div>
      <p className="small" style={{ margin: 0 }}>{proposal.summary}</p>
      <div style={{ display: 'grid', gap: 3, fontSize: 12 }} className="muted">
        {proposal.amountToman !== null ? (
          <span>مبلغ دقیق: <strong><Money rial={proposal.amountToman * 10} /></strong></span>
        ) : null}
        <span>حداکثر ریسک/زیان: {proposal.maxDownsideNote}</span>
        <span>اثر روی سبد: {proposal.portfolioRiskImpact}</span>
      </div>

      {state === 'idle' && executable ? (
        <div className="fin-actions" style={{ marginTop: 2 }}>
          <button
            type="button"
            className="btn"
            disabled={isVetoed}
            onClick={apply}
            title={isVetoed ? proposal.riskGuardianNote : 'تایید و اعمال روی دفتر مالی'}
          >
            {isVetoed ? 'مسدود توسط محافظ ریسک' : 'تایید و اجرا'}
          </button>
          <button type="button" className="fin-mini ghost" onClick={() => setState('cancelled')}>
            لغو
          </button>
        </div>
      ) : null}

      {state === 'applied' ? (
        <div className="fin-actions" style={{ marginTop: 2 }}>
          <span className="up small">✓ اعمال شد</span>
          {undoSnap ? (
            <button type="button" className="fin-mini" onClick={undo}>
              بازگردانی (Undo)
            </button>
          ) : null}
        </div>
      ) : null}

      {state === 'cancelled' ? <span className="muted small">لغو شد.</span> : null}
      {feedback ? <small className="note" role="status">{feedback}</small> : null}
    </div>
  );
}
