// Deterministic Quant Tool Registry & HITL Action Proposal Contract.
// Enforces the Golden Rule of Financial AI: Claude invokes these typed deterministic tools
// instead of computing loan math, position sizing, stress tests, or rebalancing in-weights.

import type Anthropic from '@anthropic-ai/sdk';
import { loanVsSave, type RateKind } from '@/lib/finance/bnpl';
import { evaluateRoundTrip, VENUE_COSTS, type MarketVenue } from '@/lib/quant/fees';
import { fisherRealReturnPct, nominalToEffectiveAnnualPct, sizeTradeDeterministically } from '@/lib/quant/risk-engine';
import { runMonteCarloSimulation, runPortfolioStressTest, type AssetBucketClass } from '@/lib/quant/stress-test';
import { evaluateRiskGuardian, type RiskGuardianVerdict } from './specialists';

export type HitlActionKind = 'set_budget' | 'add_goal' | 'set_price_alert' | 'dca_plan';

export interface HitlActionProposal {
  readonly id: string;
  readonly kind: HitlActionKind;
  readonly title: string;
  readonly summary: string;
  readonly amountToman: number | null;
  readonly estimatedCostToman: number;
  readonly maxDownsideNote: string;
  readonly portfolioRiskImpact: string;
  readonly riskGuardianStatus: 'approved' | 'caution' | 'vetoed';
  readonly riskGuardianNote: string;
  /** Typed payload applied locally in FinanceProvider / Alerts ONLY when user clicks «تایید و اجرا» */
  readonly payload: Record<string, unknown>;
}

export interface ToolExecutionContext {
  readonly scrubbedSummary: Record<string, unknown>;
  readonly riskVerdict: RiskGuardianVerdict;
  readonly proposals: HitlActionProposal[];
}

export const QUANT_AGENT_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'compute_loan_vs_save',
    description:
      'Deterministically computes Iranian bank/BNPL loan monthly installment, effective compounded annual interest rate vs inflation arbitrage, and exact Loan vs Save comparison (supports terms > 120 months). Always call this instead of calculating loan math manually.',
    input_schema: {
      type: 'object',
      properties: {
        priceToman: { type: 'number', description: 'Total item or loan target price in Toman' },
        savedToman: { type: 'number', description: 'Cash already saved in Toman' },
        downPct: { type: 'number', description: 'Down payment percentage (0-100)' },
        months: { type: 'number', description: 'Loan term in months (1-360)' },
        ratePct: { type: 'number', description: 'Annual nominal interest rate % (e.g. 23)' },
        rateKind: { type: 'string', enum: ['declining', 'flat'], description: 'declining (bank annuity) or flat (shop installment)' },
        expectedInflationPct: { type: 'number', description: 'Expected annual price/inflation growth % (e.g. 40)' },
        safeYieldPct: { type: 'number', description: 'Fixed-income savings annual yield % (e.g. 30)' },
      },
      required: ['priceToman', 'months', 'ratePct'],
    },
  },
  {
    name: 'size_trade_with_risk_guardian',
    description:
      'Deterministically sizes a trade using Fractional Kelly + ATR stop distance, asymmetric Iranian fees/tax, automatic leverage step-down before liquidation, drawdown circuit breaker, and Risk Guardian emergency-bucket VETO check. Never estimate position sizes manually.',
    input_schema: {
      type: 'object',
      properties: {
        equityToman: { type: 'number', description: 'Deployable trading capital in Toman' },
        riskPctPerTrade: { type: 'number', description: 'Risk % of equity per trade (0.25-3)' },
        entryPrice: { type: 'number', description: 'Entry price' },
        stopLossPrice: { type: 'number', description: 'Stop loss price' },
        takeProfitPrice: { type: 'number', description: 'Optional take profit price' },
        side: { type: 'string', enum: ['long', 'short'] },
        venue: { type: 'string', enum: ['tse_spot', 'tse_gold_etf', 'gold_melted', 'gold_coin', 'iran_crypto', 'global_perp'] },
        requestedLeverage: { type: 'number', description: 'Requested leverage (1 for spot, 1-20 for global_perp)' },
        currentDrawdownPct: { type: 'number', description: 'Current portfolio drawdown from peak %' },
      },
      required: ['equityToman', 'riskPctPerTrade', 'entryPrice', 'stopLossPrice', 'side', 'venue'],
    },
  },
  {
    name: 'simulate_portfolio_stress',
    description:
      'Runs the 5 historical Iranian market shock scenarios (FX +35%, coin bubble burst -20%, TSE 5-day sell-queue lock, crypto -40%, 50% stagflation) plus 500-path correlated Monte Carlo on a Toman allocation before making major portfolio changes.',
    input_schema: {
      type: 'object',
      properties: {
        byClassToman: {
          type: 'object',
          description: 'Portfolio allocation in Toman keyed by cash_rial, fixed_income, usd_usdt, gold, coin, tse, crypto',
        },
        monthlyExpenseToman: { type: 'number', description: 'Monthly living expense in Toman' },
        annualInflationPct: { type: 'number', description: 'Expected annual inflation %' },
        horizonMonths: { type: 'number', description: 'Monte Carlo horizon in months (12, 24, 36)' },
      },
      required: ['byClassToman'],
    },
  },
  {
    name: 'evaluate_trade_cost_and_real_return',
    description:
      'Deterministically computes asymmetric execution fees/tax/slippage/funding round-trip cost and Fisher real purchasing-power return above inflation.',
    input_schema: {
      type: 'object',
      properties: {
        venue: { type: 'string', enum: ['tse_spot', 'tse_gold_etf', 'gold_melted', 'gold_coin', 'gold_jewelry', 'iran_crypto', 'global_perp'] },
        side: { type: 'string', enum: ['long', 'short'] },
        entryPrice: { type: 'number' },
        exitPrice: { type: 'number' },
        leverage: { type: 'number' },
        holdHours: { type: 'number' },
        annualInflationPct: { type: 'number' },
      },
      required: ['venue', 'side', 'entryPrice', 'exitPrice'],
    },
  },
  {
    name: 'propose_hitl_action',
    description:
      'Creates a transparent Human-in-the-Loop Confirm/Cancel Action Card for the user UI (e.g., setting a category budget, creating a savings goal, setting a price alert, or adopting a DCA plan). Risk Guardian automatically validates or vetoes the proposal.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['set_budget', 'add_goal', 'set_price_alert', 'dca_plan'] },
        title: { type: 'string', description: 'Short Persian title for the action card' },
        summary: { type: 'string', description: 'Clear 1-sentence Persian explanation' },
        amountToman: { type: 'number', description: 'Exact Toman amount involved (if applicable)' },
        maxDownsideNote: { type: 'string', description: 'Exact downside / risk note in Persian' },
        payload: { type: 'object', description: 'Structured parameters (e.g., { categoryName, monthlyToman } or { goalName, targetToman, months } or { asset, dir, value })' },
      },
      required: ['kind', 'title', 'summary', 'maxDownsideNote', 'payload'],
    },
  },
];

const numVal = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);

/** Executes a single deterministic quant tool call with full validation and Risk Guardian enforcement. */
export function executeQuantTool(
  name: string,
  rawInput: unknown,
  ctx: ToolExecutionContext,
): Record<string, unknown> {
  const inp = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>;

  switch (name) {
    case 'compute_loan_vs_save': {
      const priceRial = Math.max(0, numVal(inp.priceToman, 0)) * 10;
      const savedRial = Math.max(0, numVal(inp.savedToman, 0)) * 10;
      const downPct = Math.max(0, Math.min(100, numVal(inp.downPct, 0)));
      const months = Math.max(1, Math.min(360, Math.round(numVal(inp.months, 12))));
      const ratePct = Math.max(0, Math.min(300, numVal(inp.ratePct, 23)));
      const rateKind: RateKind = inp.rateKind === 'flat' ? 'flat' : 'declining';
      const growthPct = Math.max(-50, Math.min(200, numVal(inp.expectedInflationPct, 40)));
      const saveYieldPct = Math.max(0, Math.min(100, numVal(inp.safeYieldPct, 30)));

      const res = loanVsSave({ priceRial, savedRial, downPct, months, ratePct, rateKind, growthPct, saveYieldPct });
      const effectiveLoanRatePct = Math.round(res.effectivePct * 10) / 10;
      const realLoanRatePct = Math.round(fisherRealReturnPct(effectiveLoanRatePct, growthPct) * 10) / 10;
      const nominalToEff = Math.round(nominalToEffectiveAnnualPct(ratePct) * 10) / 10;

      return {
        loanAmountToman: Math.round(res.loanRial / 10),
        downPaymentToman: Math.round(res.downRial / 10),
        monthlyInstallmentToman: Math.round(res.monthlyRial / 10),
        totalPaidToman: Math.round(res.totalPaidRial / 10),
        totalInterestToman: Math.round(res.interestRial / 10),
        effectiveAnnualRatePct: effectiveLoanRatePct,
        nominalCompoundedAnnualPct: nominalToEff,
        realLoanCostVsInflationPct: realLoanRatePct,
        arbitrageAdvantage: realLoanRatePct < -3 ? 'وام ارزان‌تر از تورم (آربیتراژ مثبت به نفع وام)' : realLoanRatePct > 3 ? 'وام گران‌تر از تورم (تسویه زودتر یا پس‌انداز به‌صرفه‌تر)' : 'تقریباً خنثی نسبت به تورم',
        saveBuyMonth: res.saveBuyMonth,
        loanEndBalanceToman: Math.round(res.loanLeftRial / 10),
        saveEndBalanceToman: Math.round(res.saveLeftRial / 10),
        diffSaveMinusLoanToman: Math.round(res.diffRial / 10),
        verdict: res.verdict,
      };
    }

    case 'size_trade_with_risk_guardian': {
      const venue = (Object.keys(VENUE_COSTS).includes(String(inp.venue)) ? String(inp.venue) : 'tse_spot') as MarketVenue;
      const requestedLev = Math.max(1, numVal(inp.requestedLeverage, 1));
      const equityToman = Math.max(0, numVal(inp.equityToman, 0));

      // Hard Risk Guardian Veto BEFORE sizing if emergency/cheque risk blocks active/leveraged trading
      if (!ctx.riskVerdict.approved && (requestedLev > 1 || venue === 'global_perp' || equityToman > ctx.riskVerdict.maxSafeDeployableToman)) {
        return {
          approved: false,
          vetoBy: 'RiskGuardianAgent',
          vetoReason: ctx.riskVerdict.vetoReasons.join(' | '),
          maxSafeDeployableToman: ctx.riskVerdict.maxSafeDeployableToman,
          maxSafeLeverage: ctx.riskVerdict.maxSafeLeverage,
        };
      }

      const cappedEquity = Math.min(equityToman, Math.max(equityToman, ctx.riskVerdict.maxSafeDeployableToman || equityToman));
      const cappedLev = Math.min(requestedLev, ctx.riskVerdict.maxSafeLeverage);
      const sized = sizeTradeDeterministically({
        equityToman: cappedEquity,
        riskPctPerTrade: numVal(inp.riskPctPerTrade, 1.5),
        entryPrice: numVal(inp.entryPrice, 0),
        stopLossPrice: numVal(inp.stopLossPrice, 0),
        takeProfitPrice: typeof inp.takeProfitPrice === 'number' ? inp.takeProfitPrice : null,
        side: inp.side === 'short' ? 'short' : 'long',
        venue,
        requestedLeverage: cappedLev,
        currentDrawdownPct: numVal(inp.currentDrawdownPct, 0),
      });
      return { ...sized, riskGuardianMaxLeverage: ctx.riskVerdict.maxSafeLeverage };
    }

    case 'simulate_portfolio_stress': {
      const rawMap = (inp.byClassToman && typeof inp.byClassToman === 'object' ? inp.byClassToman : {}) as Record<string, unknown>;
      const classes: AssetBucketClass[] = ['cash_rial', 'fixed_income', 'usd_usdt', 'gold', 'coin', 'tse', 'crypto'];
      const byClassRial: Partial<Record<AssetBucketClass, number>> = {};
      for (const c of classes) {
        const v = numVal(rawMap[c], 0);
        if (v > 0) byClassRial[c] = v * 10;
      }
      const alloc = {
        byClassRial,
        monthlyExpenseRial: numVal(inp.monthlyExpenseToman, 0) * 10,
        annualInflationPct: numVal(inp.annualInflationPct, 40),
      };
      const shocks = runPortfolioStressTest(alloc).map((s) => ({
        scenario: s.title,
        nominalDeltaPct: s.nominalDeltaPct,
        realDeltaPct: s.realDeltaPct,
        nominalDeltaToman: Math.round(s.nominalDeltaRial / 10),
        illiquidSharePct: s.illiquidSharePct,
        emergencyMonthsAfter: s.emergencyMonthsAfter,
        severity: s.severity,
      }));
      const mc = runMonteCarloSimulation(alloc, { horizonMonths: numVal(inp.horizonMonths, 12), paths: 500 });
      return {
        shocks,
        monteCarlo: {
          horizonMonths: mc.horizonMonths,
          medianNominalToman: Math.round(mc.medianNominalRial / 10),
          p05NominalToman: Math.round(mc.p05NominalRial / 10),
          medianRealPct: mc.medianRealPct,
          p05RealPct: mc.p05RealPct,
          probBeatInflationPct: mc.probBeatInflationPct,
          probDeepRealLossPct: mc.probDeepRealLossPct,
        },
      };
    }

    case 'evaluate_trade_cost_and_real_return': {
      const venue = (Object.keys(VENUE_COSTS).includes(String(inp.venue)) ? String(inp.venue) : 'tse_spot') as MarketVenue;
      const rt = evaluateRoundTrip({
        venue,
        side: inp.side === 'short' ? 'short' : 'long',
        entryPrice: numVal(inp.entryPrice, 0),
        exitPrice: numVal(inp.exitPrice, 0),
        leverage: numVal(inp.leverage, 1),
        holdHours: numVal(inp.holdHours, 0),
      });
      const inf = numVal(inp.annualInflationPct, 40);
      return {
        ...rt,
        annualRealVsInflationPct: Math.round(fisherRealReturnPct(rt.netReturnPct, inf) * 10) / 10,
      };
    }

    case 'propose_hitl_action': {
      const kind = (['set_budget', 'add_goal', 'set_price_alert', 'dca_plan'].includes(String(inp.kind))
        ? String(inp.kind)
        : 'dca_plan') as HitlActionKind;
      const amountToman = typeof inp.amountToman === 'number' && Number.isFinite(inp.amountToman) && inp.amountToman > 0
        ? Math.round(inp.amountToman)
        : null;
      const riskStatus: HitlActionProposal['riskGuardianStatus'] =
        !ctx.riskVerdict.approved && kind === 'dca_plan' && amountToman !== null && amountToman > ctx.riskVerdict.maxSafeDeployableToman
          ? 'vetoed'
          : ctx.riskVerdict.warnings.length > 0
            ? 'caution'
            : 'approved';

      const proposal: HitlActionProposal = {
        id: `act-${ctx.proposals.length + 1}-${Date.now().toString(36)}`,
        kind,
        title: String(inp.title ?? 'پیشنهاد اقدام').slice(0, 90),
        summary: String(inp.summary ?? '').slice(0, 260),
        amountToman,
        estimatedCostToman: 0,
        maxDownsideNote: String(inp.maxDownsideNote ?? 'بدون ریسک از دست رفتن اصل سرمایه').slice(0, 180),
        portfolioRiskImpact: riskStatus === 'vetoed'
          ? 'ردشده توسط محافظ ریسک (تهدید صندوق اضطراری یا تعهدات ۳۰روزه)'
          : ctx.riskVerdict.warnings[0] ?? 'در محدوده امن بودجه و ریسک سبد',
        riskGuardianStatus: riskStatus,
        riskGuardianNote: riskStatus === 'vetoed'
          ? ctx.riskVerdict.vetoReasons.join('؛ ')
          : ctx.riskVerdict.warnings.join('؛ ') || 'تایید شده توسط Risk Guardian',
        payload: (inp.payload && typeof inp.payload === 'object' ? inp.payload : {}) as Record<string, unknown>,
      };
      if (ctx.proposals.length < 3) ctx.proposals.push(proposal);
      return { recorded: true, proposalId: proposal.id, riskGuardianStatus: proposal.riskGuardianStatus, riskGuardianNote: proposal.riskGuardianNote };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

export { evaluateRiskGuardian };
