// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fillCalculatorHtml } from './render';
import { mountCalculator } from './calculatorPage';

/**
 * The calculator page as the build serves it — calculator/index.html with its
 * shared head, header and footer filled in — taken over by its script.
 */

const html = fillCalculatorHtml(
  readFileSync(resolve(__dirname, '..', '..', 'calculator', 'index.html'), 'utf8')
);
const body = /<body>([\s\S]*)<\/body>/.exec(html)![1];

const nameField = (n: number) => screen.getByLabelText(`Player ${n} name`) as HTMLInputElement;
const amountField = (n: number) =>
  screen.getByLabelText(`Player ${n} won or lost, in dollars (minus for lost)`) as HTMLInputElement;
const output = () => document.getElementById('calc-out')!;

async function fill(user: ReturnType<typeof userEvent.setup>, entries: [string, string][]) {
  for (const [i, [name, amount]] of entries.entries()) {
    await user.clear(nameField(i + 1));
    if (name) await user.type(nameField(i + 1), name);
    await user.clear(amountField(i + 1));
    if (amount) await user.type(amountField(i + 1), amount);
  }
}

beforeEach(() => {
  document.body.innerHTML = body;
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the calculator page, before its script runs', () => {
  it('explains itself and links to the app, with the form held back', () => {
    // With JavaScript off this is all there is: the form stays hidden, the
    // noscript note says why, and the way to the app is there.
    expect(document.querySelector('h1')?.textContent).toBe('Who pays whom after the round');
    expect((document.getElementById('calc') as HTMLFormElement).hidden).toBe(true);
    expect(body).toMatch(/<noscript>[\s\S]*href="\/"[\s\S]*<\/noscript>/);
    expect(screen.getAllByRole('link', { name: 'Open Trunk' }).map((a) => a.getAttribute('href'))).toEqual(['/', '/']);
    expect(document.body.textContent).toMatch(/Nothing you type here is stored or sent anywhere/);
  });

  it('carries no inline script, only its bundled module', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0][1]).toContain('type="module" src="/src/site/calculatorEntry.ts"');
    expect(scripts[0][2].trim()).toBe('');
    expect(html).not.toMatch(/\son\w+\s*=/i);
  });
});

describe('the calculator page, running', () => {
  it('shows the form with four labelled rows and an announced result area', () => {
    mountCalculator();
    expect((document.getElementById('calc') as HTMLFormElement).hidden).toBe(false);
    for (let n = 1; n <= 4; n += 1) {
      expect(nameField(n)).toBeTruthy();
      expect(amountField(n)).toBeTruthy();
      expect(screen.getByRole('button', { name: `Remove player ${n}` })).toBeTruthy();
    }
    expect(output().getAttribute('aria-live')).toBe('polite');
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('settles a balanced group in the fewest payments, by keyboard alone', async () => {
    const user = userEvent.setup();
    mountCalculator();
    await fill(user, [
      ['Al', '45'],
      ['Bo', '-30'],
      ['Cy', '−15'],
      ['Di', ''],
    ]);
    // Enter in a field is Settle up.
    await user.type(amountField(3), '{Enter}');
    const list = within(output()).getByRole('list');
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Bo pays Al $30',
      'Cy pays Al $15',
    ]);
    expect(output().textContent).toMatch(/^2 payments settle it:/);
    expect((screen.getByRole('button', { name: 'Copy the payments' }) as HTMLButtonElement).hidden).toBe(false);
  });

  it('says by how much the amounts are off, and shows no payments', async () => {
    const user = userEvent.setup();
    mountCalculator();
    await fill(user, [
      ['Al', '45'],
      ['Bo', '-40'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    expect(output().textContent).toMatch(/The winnings come to \$5 more than the losses/);
    expect(within(output()).queryByRole('list')).toBeNull();
    expect((document.getElementById('calc-copy') as HTMLButtonElement).hidden).toBe(true);
  });

  it('marks the fields at fault', async () => {
    const user = userEvent.setup();
    mountCalculator();
    await fill(user, [
      ['Bo', '10'],
      ['bo', '-10'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    expect(output().textContent).toBe('Two players are called bo — add an initial to one of them.');
    expect(nameField(1).getAttribute('aria-invalid')).toBe('true');
    expect(nameField(2).getAttribute('aria-invalid')).toBe('true');

    await user.clear(nameField(2));
    await user.type(nameField(2), 'Cy');
    // Typing takes the stale answer down; the next Settle up clears the marks.
    expect(output().textContent).toBe('');
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    expect(nameField(1).hasAttribute('aria-invalid')).toBe(false);
    expect(output().textContent).toMatch(/Cy pays Bo \$10/);
  });

  it('adds rows up to twelve and removes them down to two, renumbering as it goes', async () => {
    const user = userEvent.setup();
    mountCalculator();
    const add = screen.getByRole('button', { name: 'Add a player' }) as HTMLButtonElement;
    for (let i = 0; i < 8; i += 1) await user.click(add);
    expect(document.querySelectorAll('.calc-row')).toHaveLength(12);
    expect(add.disabled).toBe(true);
    // The new row's name field takes focus, ready to type.
    expect(document.activeElement).toBe(nameField(12));

    await user.type(nameField(2), 'Bo');
    await user.click(screen.getByRole('button', { name: 'Remove player 1' }));
    expect(nameField(1).value).toBe('Bo');
    expect(add.disabled).toBe(false);
    for (let i = 0; i < 9; i += 1) await user.click(screen.getByRole('button', { name: 'Remove player 1' }));
    expect(document.querySelectorAll('.calc-row')).toHaveLength(2);
    expect((screen.getByRole('button', { name: 'Remove player 1' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('copies the payments as plain lines, and says so', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    mountCalculator();
    await fill(user, [
      ['Al', '20'],
      ['Bo', '-12.50'],
      ['Cy', '-7.50'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByRole('button', { name: 'Copy the payments' }));
    expect(writeText).toHaveBeenCalledWith('Bo pays Al $12.50\nCy pays Al $7.50');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied.'));
  });

  it('stores nothing and sends nothing', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    mountCalculator();
    await fill(user, [
      ['Al', '5'],
      ['Bo', '-5'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Settle up' }));
    expect(output().textContent).toMatch(/Bo pays Al \$5/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});
