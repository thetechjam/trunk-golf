import { formatMoney } from '../games/payments';
import {
  MAX_ROWS,
  MIN_ROWS,
  paymentLine,
  settleRows,
  unbalancedMessage,
  type CalcRow,
} from './calculator';

/**
 * The calculator page's behaviour: rows to add and remove, a Settle up that
 * shows the payments, and Copy.
 *
 * Plain DOM, no React: the page is a form and a list, and the app's bundle
 * would be most of a megabyte to draw them. The page's markup is
 * calculator/index.html; this only takes it over. The form starts `hidden`
 * and is shown from here, so with JavaScript off the page is its explanation
 * and a link to the app rather than a form that does nothing.
 *
 * Nothing is stored and nothing is sent. No storage, no fetch — the page says
 * so, and src/site/calculatorPage.dom.test.ts holds it to that.
 */

const STARTING_ROWS = 4;

export function mountCalculator(doc: Document = document): void {
  const form = doc.getElementById('calc') as HTMLFormElement | null;
  const list = doc.getElementById('calc-rows');
  const add = doc.getElementById('calc-add') as HTMLButtonElement | null;
  const out = doc.getElementById('calc-out');
  const copy = doc.getElementById('calc-copy') as HTMLButtonElement | null;
  const copied = doc.getElementById('calc-copied');
  if (!form || !list || !add || !out || !copy || !copied) return;

  let rows: CalcRow[] = Array.from({ length: STARTING_ROWS }, () => ({ name: '', amount: '' }));
  let lines: string[] = [];

  /** What is typed now, read back from the fields. */
  const read = (): CalcRow[] =>
    [...list.querySelectorAll<HTMLElement>('.calc-row')].map((row) => ({
      name: row.querySelector<HTMLInputElement>('input[data-field="name"]')!.value,
      amount: row.querySelector<HTMLInputElement>('input[data-field="amount"]')!.value,
    }));

  const field = (id: string, label: string, value: string, kind: 'name' | 'amount') => {
    const lab = doc.createElement('label');
    lab.className = 'sr-only';
    lab.htmlFor = id;
    lab.textContent = label;
    const input = doc.createElement('input');
    input.id = id;
    input.type = 'text';
    input.value = value;
    input.dataset.field = kind;
    input.autocomplete = 'off';
    if (kind === 'name') {
      input.placeholder = 'Name';
      input.autocapitalize = 'words';
    } else {
      // No inputmode="decimal": the iPhone's decimal pad has no minus key, and
      // half of these numbers are negative.
      input.placeholder = '+45 or −45';
    }
    return [lab, input] as const;
  };

  /** Draws the rows from `rows`; `focus` is the row whose name field gets focus. */
  const draw = (focus?: number) => {
    list.replaceChildren(
      ...rows.map((r, i) => {
        const n = i + 1;
        const row = doc.createElement('div');
        row.className = 'calc-row';
        const [nameLabel, name] = field(`calc-name-${n}`, `Player ${n} name`, r.name, 'name');
        const [amountLabel, amount] = field(
          `calc-amount-${n}`,
          `Player ${n} won or lost, in dollars (minus for lost)`,
          r.amount,
          'amount'
        );
        const remove = doc.createElement('button');
        remove.type = 'button';
        remove.className = 'calc-remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove player ${n}`);
        remove.disabled = rows.length <= MIN_ROWS;
        remove.addEventListener('click', () => {
          rows = read();
          rows.splice(i, 1);
          draw(Math.min(i, rows.length - 1));
          clear();
        });
        row.append(nameLabel, name, amountLabel, amount, remove);
        return row;
      })
    );
    add.disabled = rows.length >= MAX_ROWS;
    if (focus !== undefined) doc.getElementById(`calc-name-${focus + 1}`)?.focus();
  };

  /** Takes down an answer the fields no longer match. */
  const clear = () => {
    if (!out.hasChildNodes() && copy.hidden) return;
    out.replaceChildren();
    copy.hidden = true;
    copied.textContent = '';
    lines = [];
  };

  const say = (text: string, className?: string) => {
    const p = doc.createElement('p');
    p.textContent = text;
    if (className) p.className = className;
    return p;
  };

  const settle = () => {
    const now = read();
    const result = settleRows(now);
    for (const input of list.querySelectorAll('input')) input.removeAttribute('aria-invalid');
    copied.textContent = '';
    lines = [];
    copy.hidden = true;

    if (result.kind === 'empty') {
      out.replaceChildren(say('Type each player’s name and what they won or lost first.'));
      return;
    }
    if (result.kind === 'invalid') {
      for (const i of result.rows) {
        list
          .querySelector<HTMLInputElement>(`#calc-${result.field}-${i + 1}`)
          ?.setAttribute('aria-invalid', 'true');
      }
      out.replaceChildren(say(result.message, 'calc-error'));
      return;
    }
    if (result.kind === 'unbalanced') {
      out.replaceChildren(say(unbalancedMessage(result.off), 'calc-error'));
      return;
    }
    if (result.payments.length === 0) {
      out.replaceChildren(say('Everyone is even. Nobody pays anybody.'));
      return;
    }

    lines = result.payments.map(paymentLine);
    const n = result.payments.length;
    const ul = doc.createElement('ul');
    ul.className = 'payments';
    for (const t of result.payments) {
      const li = doc.createElement('li');
      const b = doc.createElement('b');
      b.textContent = formatMoney(t.amount);
      li.append(`${t.from} pays ${t.to} `, b);
      ul.append(li);
    }
    out.replaceChildren(say(`${n} ${n === 1 ? 'payment settles' : 'payments settle'} it:`), ul);
    copy.hidden = false;
  };

  add.addEventListener('click', () => {
    if (rows.length >= MAX_ROWS) return;
    rows = [...read(), { name: '', amount: '' }];
    draw(rows.length - 1);
    clear();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    settle();
  });

  // A changed figure makes the payments on screen wrong; they come down until
  // Settle up is pressed again rather than being redone on every keystroke,
  // which would have the live region read out a new list per digit typed.
  list.addEventListener('input', clear);

  copy.addEventListener('click', () => {
    const text = lines.join('\n');
    const done = () => (copied.textContent = 'Copied.');
    const failed = () => (copied.textContent = 'Couldn’t copy. Select the list and copy it instead.');
    const clip = doc.defaultView?.navigator.clipboard;
    if (!clip?.writeText) return failed();
    clip.writeText(text).then(done, failed);
  });

  draw();
  form.hidden = false;
}
