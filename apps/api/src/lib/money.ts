/** All money is integer paise. Rounding is half-up, done with BigInt so large values cannot lose precision. */
export const mulDivRound = (a: number, b: number, d: number): number => {
  if (a < 0 || b < 0 || d <= 0) throw new Error('mulDivRound expects non-negative a, b and positive d');
  return Number((BigInt(a) * BigInt(b) * 2n + BigInt(d)) / (BigInt(d) * 2n));
};
export const taxOf = (amount: number, bps: number) => mulDivRound(amount, bps, 10000);

export interface DocLineIn { qty: number; unit: number; bps: number }
/** Tax is rounded per line, then summed. The Python service uses the same rule (docs/tax_vectors.json checks both). */
export function totals(lines: DocLineIn[]) {
  const out = lines.map((l) => { const amount = l.qty * l.unit; return { amount, tax: taxOf(amount, l.bps) }; });
  const subtotal = out.reduce((s, l) => s + l.amount, 0), tax = out.reduce((s, l) => s + l.tax, 0);
  return { lines: out, subtotal, tax, total: subtotal + tax };
}
export const addDays = (isoDate: string, days: number) => { const d = new Date(`${isoDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const today = () => new Date().toISOString().slice(0, 10);
