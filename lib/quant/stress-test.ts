// Deterministic Scenario & Stress-Test Simulator (Iranian Historical Shocks + Correlated Monte Carlo).
// Pure, zero network calls. Allows users and Risk Guardian to test portfolio resilience BEFORE executing shifts.

export type AssetBucketClass = 'cash_rial' | 'fixed_income' | 'usd_usdt' | 'gold' | 'coin' | 'tse' | 'crypto';

export interface PortfolioAllocationInput {
  /** Total value per asset class, in Rial (must be >= 0) */
  readonly byClassRial: Partial<Record<AssetBucketClass, number>>;
  /** Monthly personal living expense in Rial (used to test emergency survival after shock) */
  readonly monthlyExpenseRial?: number;
  /** Expected baseline annual inflation % (default 40%) */
  readonly annualInflationPct?: number;
  /** Fixed-income annual yield % (default 30%) */
  readonly fixedIncomeYieldPct?: number;
}

export interface ShockScenarioDef {
  readonly id: 'fx_shock_up' | 'coin_bubble_burst' | 'tse_limit_down' | 'crypto_crash' | 'stagflation_iran';
  readonly title: string;
  readonly description: string;
  /** Price shock per asset class in nominal Rial terms (e.g. +0.35 = +35%, -0.22 = -22%) */
  readonly nominalShocks: Record<AssetBucketClass, number>;
  /** Consumer-price / FX inflation shock during the scenario (used to compute real purchasing-power impact) */
  readonly inflationShock: number;
  /** Asset classes facing temporary illiquidity / sell-queue lock during the shock */
  readonly illiquidClasses: AssetBucketClass[];
}

export const IRAN_HISTORICAL_SHOCKS: readonly ShockScenarioDef[] = [
  {
    id: 'fx_shock_up',
    title: 'جهش ناگهانی ارز (+۳۵٪)',
    description: 'افزایش ۳۵٪ دلار در یک ماه، رشد سریع طلا/سکه، واکنش کند بورس و افت قدرت خرید نقد ریالی.',
    nominalShocks: {
      cash_rial: 0,
      fixed_income: 0.022,
      usd_usdt: 0.35,
      gold: 0.32,
      coin: 0.38,
      tse: 0.10,
      crypto: 0.33,
    },
    inflationShock: 0.22,
    illiquidClasses: [],
  },
  {
    id: 'coin_bubble_burst',
    title: 'تخلیه حباب سکه و اصلاح ارز (−۲۰٪)',
    description: 'ریزش ۲۰٪ حباب سکه و افت ۸٪ دلار آزاد؛ فشار شدید روی سبدهای متمرکز روی سکه.',
    nominalShocks: {
      cash_rial: 0,
      fixed_income: 0.022,
      usd_usdt: -0.08,
      gold: -0.10,
      coin: -0.22,
      tse: -0.04,
      crypto: -0.09,
    },
    inflationShock: 0.02,
    illiquidClasses: ['coin'],
  },
  {
    id: 'tse_limit_down',
    title: 'قفل صف فروش ۵روزه بورس (−۲۲٫۶٪)',
    description: 'پنج روز متوالی صف فروش ۵٪ در بورس تهران با ریسک عدم نقدشوندگی سهام.',
    nominalShocks: {
      cash_rial: 0,
      fixed_income: 0.005,
      usd_usdt: 0.04,
      gold: 0.03,
      coin: 0.03,
      tse: -0.226,
      crypto: 0.02,
    },
    inflationShock: 0.02,
    illiquidClasses: ['tse'],
  },
  {
    id: 'crypto_crash',
    title: 'سقوط ۴۰٪ بازار رمزارز',
    description: 'افت ناگهانی ۴۰٪ بیت‌کوین و آلت‌کوین‌ها در بازار جهانی همراه با رشد جزئی پرمیوم تتر.',
    nominalShocks: {
      cash_rial: 0,
      fixed_income: 0.005,
      usd_usdt: 0.02,
      gold: 0.01,
      coin: 0.01,
      tse: 0,
      crypto: -0.40,
    },
    inflationShock: 0.01,
    illiquidClasses: [],
  },
  {
    id: 'stagflation_iran',
    title: 'رکود تورمی یک‌ساله (تورم ۵۰٪ + رکود بورس)',
    description: 'تورم سالانه ۵۰٪، رشد طلا و ارز همگام با تورم، رکود اسمی بورس و فرسایش شدید نقد ریالی.',
    nominalShocks: {
      cash_rial: 0,
      fixed_income: 0.30,
      usd_usdt: 0.45,
      gold: 0.52,
      coin: 0.48,
      tse: 0.12,
      crypto: 0.25,
    },
    inflationShock: 0.50,
    illiquidClasses: ['tse'],
  },
];

export interface StressTestOutcome {
  readonly scenarioId: ShockScenarioDef['id'];
  readonly title: string;
  readonly description: string;
  readonly beforeRial: number;
  readonly afterRial: number;
  readonly nominalDeltaRial: number;
  readonly nominalDeltaPct: number;
  readonly realDeltaPct: number;
  readonly illiquidSharePct: number;
  readonly emergencyMonthsAfter: number | null;
  readonly severity: 'safe' | 'watch' | 'critical';
}

export interface MonteCarloSummary {
  readonly horizonMonths: number;
  readonly paths: number;
  readonly startRial: number;
  readonly medianNominalRial: number;
  readonly p05NominalRial: number;
  readonly p95NominalRial: number;
  /** Median real purchasing-power return % (deflated by expected inflation) */
  readonly medianRealPct: number;
  /** 5th percentile real purchasing-power return % (bad scenario) */
  readonly p05RealPct: number;
  /** 95th percentile real purchasing-power return % (good scenario) */
  readonly p95RealPct: number;
  /** Probability (0..100%) of beating expected inflation */
  readonly probBeatInflationPct: number;
  /** Probability (0..100%) of losing more than 20% in real purchasing power */
  readonly probDeepRealLossPct: number;
}

const CLASSES: AssetBucketClass[] = ['cash_rial', 'fixed_income', 'usd_usdt', 'gold', 'coin', 'tse', 'crypto'];

function sanitizeAlloc(inp: PortfolioAllocationInput): { total: number; vals: Record<AssetBucketClass, number> } {
  const vals = {} as Record<AssetBucketClass, number>;
  let total = 0;
  for (const c of CLASSES) {
    const raw = inp.byClassRial[c] ?? 0;
    const v = Number.isFinite(raw) && raw > 0 ? raw : 0;
    vals[c] = v;
    total += v;
  }
  return { total, vals };
}

/** Runs all 5 Iranian historical shock scenarios deterministically on the user's portfolio. */
export function runPortfolioStressTest(inp: PortfolioAllocationInput): StressTestOutcome[] {
  const { total, vals } = sanitizeAlloc(inp);
  const monthlyExp = Number.isFinite(inp.monthlyExpenseRial ?? NaN) && (inp.monthlyExpenseRial ?? 0) > 0 ? inp.monthlyExpenseRial! : null;

  return IRAN_HISTORICAL_SHOCKS.map((sc) => {
    if (total <= 0) {
      return {
        scenarioId: sc.id,
        title: sc.title,
        description: sc.description,
        beforeRial: 0,
        afterRial: 0,
        nominalDeltaRial: 0,
        nominalDeltaPct: 0,
        realDeltaPct: 0,
        illiquidSharePct: 0,
        emergencyMonthsAfter: null,
        severity: 'safe',
      };
    }

    let after = 0;
    let liquidAfter = 0;
    let illiquidBefore = 0;

    for (const c of CLASSES) {
      const v = vals[c];
      const next = Math.max(0, v * (1 + sc.nominalShocks[c]));
      after += next;
      if (sc.illiquidClasses.includes(c)) illiquidBefore += v;
      else liquidAfter += next;
    }

    const nominalDeltaRial = Math.round(after - total);
    const nominalDeltaPct = ((after / total) - 1) * 100;
    const realDeltaPct = ((after / total) / (1 + sc.inflationShock) - 1) * 100;
    const illiquidSharePct = (illiquidBefore / total) * 100;
    const emergencyMonthsAfter = monthlyExp ? liquidAfter / (monthlyExp * (1 + sc.inflationShock)) : null;

    let severity: StressTestOutcome['severity'] = 'safe';
    if (realDeltaPct <= -18 || (emergencyMonthsAfter !== null && emergencyMonthsAfter < 2)) {
      severity = 'critical';
    } else if (realDeltaPct <= -8 || illiquidSharePct >= 40) {
      severity = 'watch';
    }

    return {
      scenarioId: sc.id,
      title: sc.title,
      description: sc.description,
      beforeRial: Math.round(total),
      afterRial: Math.round(after),
      nominalDeltaRial,
      nominalDeltaPct: Math.round(nominalDeltaPct * 10) / 10,
      realDeltaPct: Math.round(realDeltaPct * 10) / 10,
      illiquidSharePct: Math.round(illiquidSharePct * 10) / 10,
      emergencyMonthsAfter: emergencyMonthsAfter !== null ? Math.round(emergencyMonthsAfter * 10) / 10 : null,
      severity,
    };
  });
}

/** Deterministic PRNG (Mulberry32) so simulations are reproducible across renders and tests. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Correlated Iranian-economy fat-tail Monte Carlo simulation (common Rial FX factor + idiosyncratic Student-t shocks).
 * Captures the empirical ~0.68–0.78 correlation across USD/Gold/Coin/Crypto in Iran rather than assuming independence.
 */
export function runMonteCarloSimulation(
  inp: PortfolioAllocationInput,
  opts: { horizonMonths?: number; paths?: number; seed?: number } = {},
): MonteCarloSummary {
  const { total, vals } = sanitizeAlloc(inp);
  const horizonMonths = Math.max(1, Math.min(60, Math.round(opts.horizonMonths ?? 12)));
  const paths = Math.max(100, Math.min(2000, Math.round(opts.paths ?? 500)));
  const infAnnual = Math.max(0, Math.min(150, inp.annualInflationPct ?? 40)) / 100;
  const fixedAnnual = Math.max(0, Math.min(80, inp.fixedIncomeYieldPct ?? 30)) / 100;

  if (total <= 0) {
    return {
      horizonMonths,
      paths,
      startRial: 0,
      medianNominalRial: 0,
      p05NominalRial: 0,
      p95NominalRial: 0,
      medianRealPct: 0,
      p05RealPct: 0,
      p95RealPct: 0,
      probBeatInflationPct: 0,
      probDeepRealLossPct: 0,
    };
  }

  const weights = {} as Record<AssetBucketClass, number>;
  for (const c of CLASSES) weights[c] = vals[c] / total;

  // Calibrated annual drift, FX factor loading (Iran empirical correlation), and idiosyncratic annual vol
  const params: Record<AssetBucketClass, { drift: number; fxBeta: number; idioVol: number }> = {
    cash_rial:    { drift: 0,                fxBeta: 0.0,  idioVol: 0.00 },
    fixed_income: { drift: fixedAnnual,      fxBeta: 0.0,  idioVol: 0.01 },
    usd_usdt:     { drift: infAnnual * 0.95, fxBeta: 1.0,  idioVol: 0.05 },
    gold:         { drift: infAnnual * 1.05, fxBeta: 0.95, idioVol: 0.14 },
    coin:         { drift: infAnnual * 1.03, fxBeta: 0.95, idioVol: 0.22 },
    tse:          { drift: infAnnual * 0.85, fxBeta: 0.50, idioVol: 0.28 },
    crypto:       { drift: infAnnual * 1.10, fxBeta: 0.70, idioVol: 0.58 },
  };

  const fxAnnualVol = 0.24;
  const dt = 1 / 12;
  const sqrtDt = Math.sqrt(dt);
  const rand = mulberry32(opts.seed ?? 14050927);
  const gauss = () => {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
  // Heavy-tailed Student-t(df=5) standardized to unit variance (captures Iranian step jumps)
  const studentT5 = () => {
    const z = gauss();
    let chi2 = 0;
    for (let k = 0; k < 5; k++) {
      const g = gauss();
      chi2 += g * g;
    }
    return (z / Math.sqrt(chi2 / 5)) * Math.sqrt(3 / 5);
  };

  const infMult = Math.pow(1 + infAnnual, horizonMonths / 12);
  const finals: number[] = [];
  const realPcts: number[] = [];
  let beatInf = 0;
  let deepLoss = 0;

  for (let p = 0; p < paths; p++) {
    let eq = total;
    for (let m = 0; m < horizonMonths; m++) {
      const fxShock = studentT5() * fxAnnualVol * sqrtDt;
      let stepReturn = 0;
      for (const c of CLASSES) {
        const w = weights[c];
        if (w <= 0) continue;
        const pr = params[c];
        const idio = pr.idioVol > 0 ? studentT5() * pr.idioVol * sqrtDt : 0;
        const logR = (pr.drift - 0.5 * (pr.idioVol ** 2 + (pr.fxBeta * fxAnnualVol) ** 2)) * dt + pr.fxBeta * fxShock + idio;
        stepReturn += w * (Math.exp(Math.max(-2.5, Math.min(2.5, logR))) - 1);
      }
      eq = Math.max(0, eq * (1 + stepReturn));
    }
    finals.push(eq);
    const realPct = ((eq / total) / infMult - 1) * 100;
    realPcts.push(realPct);
    if (realPct >= 0) beatInf++;
    if (realPct <= -20) deepLoss++;
  }

  finals.sort((a, b) => a - b);
  realPcts.sort((a, b) => a - b);
  const q = (arr: number[], frac: number) => arr[Math.max(0, Math.min(arr.length - 1, Math.floor(arr.length * frac)))];

  return {
    horizonMonths,
    paths,
    startRial: Math.round(total),
    medianNominalRial: Math.round(q(finals, 0.5)),
    p05NominalRial: Math.round(q(finals, 0.05)),
    p95NominalRial: Math.round(q(finals, 0.95)),
    medianRealPct: Math.round(q(realPcts, 0.5) * 10) / 10,
    p05RealPct: Math.round(q(realPcts, 0.05) * 10) / 10,
    p95RealPct: Math.round(q(realPcts, 0.95) * 10) / 10,
    probBeatInflationPct: Math.round((beatInf / paths) * 100),
    probDeepRealLossPct: Math.round((deepLoss / paths) * 100),
  };
}
