// Majątek i długi (bez DOM): wartość netto, plan spłaty, cele. Kwoty w groszach.
// Odpowiada logic/wealth.py w programie na komputerze.

export const AVALANCHE = "avalanche"; // najpierw najwyżej oprocentowany
export const SNOWBALL = "snowball";   // najpierw najmniejsze saldo
export const MAX_MONTHS = 600;

export function wealthSummary(assets, loans) {
  const sum = (list, key) => list.reduce((acc, x) => acc + x[key], 0);
  const totalAssets = assets.reduce((acc, a) => acc + (a.current ?? a.balance), 0);
  const debts = sum(loans, "balance");
  return { assets: totalAssets, debts, netWorth: totalAssets - debts,
    monthlyPayments: sum(loans.filter((l) => l.balance > 0), "payment") };
}

const priority = (strategy) => (strategy === SNOWBALL
  ? (a, b) => a.balance - b.balance || b.rate_bp - a.rate_bp
  : (a, b) => b.rate_bp - a.rate_bp || a.balance - b.balance);

/** Symulacja miesiąc po miesiącu; nadwyżka (extra + raty spłaconych, gdy rollover) idzie
 *  na pierwszy niespłacony kredyt wg strategii. Zwraca { months, interest, results }. */
export function simulate(loans, extra = 0, strategy = AVALANCHE, rollover = true) {
  const order = loans.filter((l) => l.balance > 0).sort(priority(strategy));
  const state = order.map((l) => ({ loan: l, balance: l.balance, interest: 0, months: null }));
  let freed = 0;
  let month = 0;
  const open = () => state.filter((s) => s.months === null);
  while (open().length && month < MAX_MONTHS) {
    month += 1;
    let budget = extra + (rollover ? freed : 0);
    for (const s of open()) {
      const accrued = Math.round((s.balance * s.loan.rate_bp) / 120000);
      s.interest += accrued;
      s.balance += accrued;
      const paid = Math.min(s.loan.payment, s.balance);
      s.balance -= paid;
      if (s.balance <= 0) {
        s.months = month;
        freed += s.loan.payment;
        budget += s.loan.payment - paid;
      }
    }
    for (const s of open()) {
      if (budget <= 0) break;
      const paid = Math.min(budget, s.balance);
      s.balance -= paid;
      budget -= paid;
      if (s.balance <= 0) { s.months = month; freed += s.loan.payment; }
    }
  }
  const never = state.some((s) => s.months === null);
  return {
    months: never ? null : Math.max(0, ...state.map((s) => s.months)),
    interest: state.reduce((acc, s) => acc + s.interest, 0),
    results: [...state].sort((a, b) => (a.months ?? Infinity) - (b.months ?? Infinity)),
  };
}

export function baseline(loans) { return simulate(loans, 0, AVALANCHE, false); }

/** 'RRRR-MM' po `months` miesiącach od miesiąca `start` ('RRRR-MM'). */
export function monthAfter(start, months) {
  const [y, m] = start.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Ile odkładać miesięcznie (grosze, w górę do pełnych złotych); null bez terminu lub gdy cel osiągnięty. */
export function monthlyNeeded(goal, todayIso) {
  const remaining = goal.target - goal.saved;
  if (!goal.deadline || remaining <= 0) return null;
  const [ty, tm] = todayIso.split("-").map(Number);
  const [dy, dm] = goal.deadline.split("-").map(Number);
  const months = Math.max((dy - ty) * 12 + (dm - tm), 1);
  return Math.ceil(remaining / months / 100) * 100;
}
