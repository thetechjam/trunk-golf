import { describe, it, expect } from 'vitest';
import { MAX_ROWS, parseAmount, paymentLine, settleRows, unbalancedMessage, type CalcRow } from './calculator';

const rows = (...pairs: [string, string][]): CalcRow[] => pairs.map(([name, amount]) => ({ name, amount }));

/** Payments as lines, for readable expectations. */
const settled = (r: CalcRow[]) => {
  const res = settleRows(r);
  if (res.kind !== 'settled') throw new Error(`expected settled, got ${JSON.stringify(res)}`);
  return res.payments.map(paymentLine);
};

/** What each name ends up with after the payments, in cents. */
const after = (r: CalcRow[]) => {
  const res = settleRows(r);
  if (res.kind !== 'settled') throw new Error(res.kind);
  const bal: Record<string, number> = {};
  for (const row of r) if (row.name.trim()) bal[row.name.trim()] = parseAmount(row.amount || '0')!;
  for (const t of res.payments) {
    bal[t.from] += Math.round(t.amount * 100);
    bal[t.to] -= Math.round(t.amount * 100);
  }
  return bal;
};

describe('parseAmount', () => {
  it('reads what people type', () => {
    expect(parseAmount('45')).toBe(4500);
    expect(parseAmount('-45')).toBe(-4500);
    expect(parseAmount('+45')).toBe(4500);
    expect(parseAmount('−45')).toBe(-4500); // the phone keyboard's minus
    expect(parseAmount('$20')).toBe(2000);
    expect(parseAmount('-$7.50')).toBe(-750);
    expect(parseAmount('$-7.5')).toBe(-750);
    expect(parseAmount(' 1,250 ')).toBe(125000);
    expect(parseAmount('.25')).toBe(25);
    expect(parseAmount('12.')).toBe(1200);
    expect(parseAmount('-0')).toBe(0);
  });

  it('rounds to the cent from the digits, not through floating point', () => {
    // 12.345 × 100 is 1234.4999… in binary.
    expect(parseAmount('12.345')).toBe(1235);
    expect(parseAmount('12.344')).toBe(1234);
    expect(parseAmount('-0.005')).toBe(-1);
    expect(parseAmount('0.1')).toBe(10);
  });

  it('refuses what is not a number', () => {
    for (const s of ['', ' ', 'abc', '4 5x', '--5', '+-5', '-$-5', '$', '1.2.3']) {
      expect(parseAmount(s), JSON.stringify(s)).toBeNull();
    }
  });
});

describe('settleRows', () => {
  it('settles a balanced group in the fewest payments', () => {
    // Greedy would make four payments of this; three settle it.
    const r = rows(['Al', '5'], ['Bo', '4'], ['Cy', '1'], ['Di', '-6'], ['Ed', '-4']);
    expect(settled(r)).toHaveLength(3);
    expect(Object.values(after(r))).toEqual([0, 0, 0, 0, 0]);
  });

  it('says who pays whom, in words', () => {
    expect(settled(rows(['Al', '45'], ['Bo', '-45']))).toEqual(['Bo pays Al $45']);
  });

  it('refuses amounts that do not add up, and says by how much', () => {
    expect(settleRows(rows(['Al', '45'], ['Bo', '-40']))).toEqual({ kind: 'unbalanced', off: 500 });
    expect(settleRows(rows(['Al', '45'], ['Bo', '-50.25']))).toEqual({ kind: 'unbalanced', off: -525 });
    expect(unbalancedMessage(500)).toMatch(/^The winnings come to \$5 more than the losses/);
    expect(unbalancedMessage(-525)).toMatch(/^The losses come to \$5\.25 more than the winnings/);
  });

  it('adds cents exactly', () => {
    // 0.1 + 0.2 is not 0.3 in floating point; in cents it is.
    const r = rows(['Al', '0.1'], ['Bo', '0.2'], ['Cy', '-0.3']);
    expect(settled(r)).toEqual(['Cy pays Bo $0.20', 'Cy pays Al $0.10']);
  });

  it('refuses two players with one name, whatever the case or spacing', () => {
    const res = settleRows(rows(['Bo', '10'], ['Al', '-5'], [' bo ', '-5']));
    expect(res).toMatchObject({ kind: 'invalid', field: 'name', rows: [0, 2] });
    expect(res.kind === 'invalid' && res.message).toBe('Two players are called bo — add an initial to one of them.');
  });

  it('asks for a name where there is an amount and no name', () => {
    const res = settleRows(rows(['Al', '10'], ['', '-10'], ['', '']));
    expect(res).toMatchObject({ kind: 'invalid', field: 'name', rows: [1], message: 'Give row 2 a name.' });
  });

  it('asks for a number where the amount is not one', () => {
    const res = settleRows(rows(['Al', 'ten'], ['Bo', '-10'], ['Cy', 'x']));
    expect(res).toMatchObject({ kind: 'invalid', field: 'amount', rows: [0, 2] });
    expect(res.kind === 'invalid' && res.message).toMatch(/^Rows 1 and 3: type the amount as a number/);
  });

  it('skips empty rows, reads a blank amount as even, and wants two players', () => {
    expect(settleRows(rows(['', ''], ['', '']))).toEqual({ kind: 'empty' });
    expect(settleRows(rows(['Al', ''], ['', '']))).toMatchObject({ kind: 'invalid', message: 'Add at least two players.' });
    expect(settleRows(rows(['Al', '20'], ['Bo', ''], ['Cy', '-20']))).toEqual({
      kind: 'settled',
      payments: [{ from: 'Cy', to: 'Al', amount: 20 }],
    });
    expect(settleRows(rows(['Al', '0'], ['Bo', '']))).toEqual({ kind: 'settled', payments: [] });
  });

  it(`settles a full ${MAX_ROWS}-player group exactly, in no more than eleven payments`, () => {
    const amounts = ['120', '-35.50', '64.25', '-80', '15', '-42.75', '9', '-18', '33', '-50', '7', '-22'];
    const r = amounts.map((a, i) => ({ name: `P${i + 1}`, amount: a }));
    expect(amounts.reduce((s, a) => s + parseAmount(a)!, 0)).toBe(0);
    const res = settleRows(r);
    expect(res.kind).toBe('settled');
    if (res.kind !== 'settled') return;
    expect(res.payments.length).toBeLessThanOrEqual(MAX_ROWS - 1);
    expect(Object.values(after(r)).every((c) => c === 0)).toBe(true);
    for (const t of res.payments) expect(Math.round(t.amount * 100)).toBe(t.amount * 100);
  });
});
