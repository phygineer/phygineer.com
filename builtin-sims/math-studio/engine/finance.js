// Finance & Banking: simple/compound interest, loan EMI, CAGR, and annuity (SIP).
import { MathError, roundNum, fmtNum } from './utils.js';

const MAX_PERIODS = 10000;
const MAX_LOAN_MONTHS = 1200;
const MAX_COMPOUNDS = 525600;

function needNum(name, v) {
  if (v == null || v === '') throw new MathError(`Provide '${name}'.`);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new MathError(`'${name}' must be a finite number.`);
  return n;
}
function needPos(name, v) {
  const n = needNum(name, v);
  if (n <= 0) throw new MathError(`'${name}' must be positive.`);
  return n;
}
function needNonNeg(name, v) {
  const n = needNum(name, v);
  if (n < 0) throw new MathError(`'${name}' must be zero or positive.`);
  return n;
}
function needCount(name, v, max) {
  const n = Math.floor(needNum(name, v));
  if (n < 1) throw new MathError(`'${name}' must be at least 1.`);
  if (max && n > max) throw new MathError(`'${name}' must be at most ${max.toLocaleString()}.`);
  return n;
}

export function interestGrowth({ principal, rate_pct, years, mode = 'compound', compounds_per_year = 1, continuous = false }) {
  const P = needPos('principal', principal);
  const rPct = needNonNeg('rate_pct', rate_pct);
  const t = needPos('years', years);
  const m = String(mode || 'compound').trim().toLowerCase();
  if (m !== 'simple' && m !== 'compound') throw new MathError("mode must be 'simple' or 'compound'.");
  const n = continuous ? 1 : needCount('compounds_per_year', compounds_per_year, MAX_COMPOUNDS);

  const r = rPct / 100;
  const simpleFinal = P * (1 + r * t);
  const compoundFinal = continuous ? P * Math.exp(r * t) : P * ((1 + r / n) ** (n * t));
  if (!Number.isFinite(compoundFinal) || !Number.isFinite(simpleFinal)) {
    throw new MathError('Those inputs grow too large to compute.');
  }

  const finalAmount = m === 'simple' ? simpleFinal : compoundFinal;
  const interest = finalAmount - P;
  const compoundFormula = continuous ? 'A = P e^{rt}' : 'A = P\\left(1 + \\dfrac{r}{n}\\right)^{nt}';

  const steps = [
    {
      title: 'Formula',
      latex: m === 'simple' ? 'A = P(1 + rt)' : compoundFormula,
      note: m === 'simple' ? 'Simple interest grows linearly on the original principal.' : (continuous ? 'Continuous compounding.' : `Compounded ${n}× per year.`),
    },
    {
      title: 'Substitute values',
      latex: m === 'simple'
        ? `A = ${fmtNum(P, 2)}(1 + ${roundNum(r, 6)} \\cdot ${fmtNum(t, 2)}) = ${fmtNum(simpleFinal, 2)}`
        : continuous
          ? `A = ${fmtNum(P, 2)} e^{${roundNum(r, 6)} \\cdot ${fmtNum(t, 2)}} = ${fmtNum(compoundFinal, 2)}`
          : `A = ${fmtNum(P, 2)}\\left(1 + \\frac{${roundNum(r, 6)}}{${n}}\\right)^{${n} \\cdot ${fmtNum(t, 2)}} = ${fmtNum(compoundFinal, 2)}`,
      note: '',
    },
    {
      title: 'Total interest earned',
      latex: `I = A - P = ${fmtNum(interest, 2)}`,
      note: `Simple vs Compound difference: ${fmtNum(Math.abs(compoundFinal - simpleFinal), 2)}.`,
    },
  ];

  // Curve samples
  const pts = 60;
  const series = [];
  for (let i = 0; i <= pts; i++) {
    const ti = (t * i) / pts;
    const ys = P * (1 + r * ti);
    const yc = continuous ? P * Math.exp(r * ti) : P * ((1 + r / n) ** (n * ti));
    series.push({ t: ti, simple: ys, compound: yc });
  }

  return {
    mode: m, principal: P, rate_pct: rPct, years: t,
    final_amount: roundNum(finalAmount, 2),
    interest: roundNum(interest, 2),
    simple_final: roundNum(simpleFinal, 2),
    compound_final: roundNum(compoundFinal, 2),
    steps,
    draw: { kind: 'interest', series, years: t, mode: m },
  };
}

export function loanEmi({ principal, annual_rate_pct, months }) {
  const P = needPos('principal', principal);
  const ratePct = needNonNeg('annual_rate_pct', annual_rate_pct);
  const N = needCount('months', months, MAX_LOAN_MONTHS);

  const r = (ratePct / 100) / 12;
  let emi;
  if (r === 0) {
    emi = P / N;
  } else {
    const factor = (1 + r) ** N;
    if (!Number.isFinite(factor)) throw new MathError('Loan inputs grow too large to compute.');
    emi = (P * r * factor) / (factor - 1);
  }
  const totalPayment = emi * N;
  const totalInterest = totalPayment - P;

  const steps = [
    {
      title: 'Monthly interest rate',
      latex: `r = \\frac{${fmtNum(ratePct, 2)}\\%}{12} = ${roundNum(r, 6)}`,
      note: '',
    },
    {
      title: 'EMI formula',
      latex: r === 0
        ? `\\text{EMI} = \\frac{P}{N} = ${fmtNum(emi, 2)}`
        : `\\text{EMI} = \\frac{P r (1+r)^N}{(1+r)^N - 1} = ${fmtNum(emi, 2)}`,
      note: `Monthly payment over ${N} months.`,
    },
    {
      title: 'Totals',
      latex: `\\text{Total} = ${fmtNum(totalPayment, 2)},\\quad \\text{Interest} = ${fmtNum(totalInterest, 2)}`,
      note: `Interest is ${roundNum((totalInterest / totalPayment) * 100, 1)}% of total payments.`,
    },
  ];

  // Amortization schedule (sampled to <= 60 points for clean rendering)
  let balance = P;
  const step = Math.max(1, Math.floor(N / 60));
  const schedule = [{ month: 0, balance: P, paidPrincipal: 0, paidInterest: 0 }];
  let cumP = 0, cumI = 0;
  for (let m = 1; m <= N; m++) {
    const intPart = balance * r;
    const prinPart = emi - intPart;
    balance = Math.max(0, balance - prinPart);
    cumP += prinPart;
    cumI += intPart;
    if (m % step === 0 || m === N) {
      schedule.push({ month: m, balance, paidPrincipal: cumP, paidInterest: cumI });
    }
  }

  return {
    principal: P, annual_rate_pct: ratePct, months: N,
    emi: roundNum(emi, 2),
    total_payment: roundNum(totalPayment, 2),
    total_interest: roundNum(totalInterest, 2),
    steps,
    draw: { kind: 'loan', principal: P, total_interest: totalInterest, schedule, months: N },
  };
}

export function computeCagr({ begin_value, end_value, years }) {
  const b = needPos('begin_value', begin_value);
  const e = needPos('end_value', end_value);
  const y = needPos('years', years);

  const cagr = ((e / b) ** (1 / y)) - 1;
  const cagrPct = cagr * 100;

  const steps = [
    {
      title: 'CAGR formula',
      latex: `\\text{CAGR} = \\left(\\frac{V_{\\text{end}}}{V_{\\text{begin}}}\\right)^{1/t} - 1`,
      note: 'Smoothed annualized growth rate over the period.',
    },
    {
      title: 'Substitute values',
      latex: `\\text{CAGR} = \\left(\\frac{${fmtNum(e, 2)}}{${fmtNum(b, 2)}}\\right)^{1/${fmtNum(y, 2)}} - 1 = ${roundNum(cagrPct, 2)}\\%`,
      note: '',
    },
  ];

  const series = [];
  const pts = 50;
  for (let i = 0; i <= pts; i++) {
    const ti = (y * i) / pts;
    series.push({ t: ti, value: b * ((1 + cagr) ** ti) });
  }

  return {
    begin_value: b, end_value: e, years: y,
    cagr_pct: roundNum(cagrPct, 4),
    steps,
    draw: { kind: 'cagr', series, years: y, begin_value: b, end_value: e },
  };
}

export function annuityFutureValue({ payment, rate_pct_per_period, periods }) {
  const pmt = needPos('payment', payment);
  const rPct = needNonNeg('rate_pct_per_period', rate_pct_per_period);
  const N = needCount('periods', periods, MAX_PERIODS);

  const r = rPct / 100;
  const fv = r === 0 ? pmt * N : pmt * ((((1 + r) ** N) - 1) / r);
  if (!Number.isFinite(fv)) throw new MathError('Annuity inputs grow too large to compute.');
  const deposited = pmt * N;
  const earned = fv - deposited;

  const steps = [
    {
      title: 'Future Value of an Ordinary Annuity',
      latex: r === 0
        ? `FV = PMT \\cdot n = ${fmtNum(fv, 2)}`
        : `FV = PMT \\cdot \\frac{(1+r)^n - 1}{r} = ${fmtNum(fv, 2)}`,
      note: `${N} regular deposits of ${fmtNum(pmt, 2)} at ${fmtNum(rPct, 3)}% per period.`,
    },
    {
      title: 'Breakdown',
      latex: `\\text{Deposited} = ${fmtNum(deposited, 2)},\\quad \\text{Interest earned} = ${fmtNum(earned, 2)}`,
      note: '',
    },
  ];

  const step = Math.max(1, Math.floor(N / 50));
  const series = [];
  for (let k = 0; k <= N; k += step) {
    const v = r === 0 ? pmt * k : pmt * ((((1 + r) ** k) - 1) / r);
    series.push({ k, deposited: pmt * k, value: v });
  }
  if (series[series.length - 1].k !== N) {
    series.push({ k: N, deposited, value: fv });
  }

  return {
    payment: pmt, rate_pct_per_period: rPct, periods: N,
    future_value: roundNum(fv, 2),
    total_deposited: roundNum(deposited, 2),
    interest_earned: roundNum(earned, 2),
    steps,
    draw: { kind: 'annuity', series, periods: N },
  };
}

const api = { interestGrowth, loanEmi, computeCagr, annuityFutureValue };
globalThis.MathFinance = api;
export default api;
