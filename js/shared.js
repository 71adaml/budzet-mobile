// Wspólne wydatki – odpowiednik logic/shared.py (kwoty w groszach).
// Saldo > 0: druga osoba jest mi winna; < 0: ja jestem winien drugiej osobie.

/** Mój udział w groszach (zaokrąglony jak Decimal.quantize – połówki w górę). */
export const myPart = (e) => Math.round((e.amount * e.my_share) / 100);
export const partnerPart = (e) => e.amount - myPart(e);
export const expenseBalance = (e) => (e.paid_by === "me" ? partnerPart(e) : -myPart(e));
export const settlementBalance = (s) => (s.paid_by === "partner" ? -s.amount : s.amount);

export function summarize(monthItems, allItems, settlements) {
  const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
  return {
    paidMe: sum(monthItems.filter((e) => e.paid_by === "me"), (e) => e.amount),
    paidPartner: sum(monthItems.filter((e) => e.paid_by === "partner"), (e) => e.amount),
    myCost: sum(monthItems, myPart),
    partnerCost: sum(monthItems, partnerPart),
    monthBalance: sum(monthItems, expenseBalance),
    balance: sum(allItems, expenseBalance) + sum(settlements, settlementBalance),
    count: monthItems.length,
  };
}

/** 'Ewa → Adam: 620,00 zł' albo 'Jesteście rozliczeni'. */
export function balanceText(balance, me, partner, money) {
  if (balance > 0) return `${partner} → ${me}: ${money(balance)}`;
  if (balance < 0) return `${me} → ${partner}: ${money(-balance)}`;
  return "Jesteście rozliczeni";
}

/** Wyrównanie zerujące saldo (null, gdy nie ma czego wyrównywać). */
export function settleUp(balance, today) {
  if (!balance) return null;
  return { date: today, amount: Math.abs(balance), paid_by: balance > 0 ? "partner" : "me", note: "wyrównanie" };
}

/** Wspólny wydatek z mojej transakcji z banku (zapłaciłem ja). */
export function fromTransaction(tx, myShare) {
  if (tx.amount >= 0) throw new Error("Wspólnym wydatkiem może być tylko wydatek.");
  return { date: tx.date, description: tx.description, amount: -tx.amount, paid_by: "me", my_share: myShare, transaction_id: tx.id };
}
