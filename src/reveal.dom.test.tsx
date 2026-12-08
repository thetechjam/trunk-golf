// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { revealOnMount } from './reveal';

const reveal = revealOnMount('button');

/** A header button that opens a prompt in the flow, as Back does on a dirty setup screen. */
function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>Back</button>
      {open && (
        <div role="alert" ref={reveal}>
          <button>Keep editing</button>
        </div>
      )}
    </div>
  );
}

const reducedMotion = (on: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q: string) => ({ matches: on && q.includes('reduce'), media: q }) as MediaQueryList
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('revealOnMount', () => {
  it('scrolls the opened prompt into view, only as far as needed, and focuses it', async () => {
    reducedMotion(false);
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    render(<Opener />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole('alert'));
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
  });

  it('jumps instead of gliding under reduced motion', async () => {
    reducedMotion(true);
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    render(<Opener />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'nearest' });
  });

  it('jumps a text field into view before focusing it, so the iOS keyboard does not fight a glide', async () => {
    reducedMotion(false);
    const order: string[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, arg) {
      order.push(`scroll ${JSON.stringify(arg)}`);
    });
    const revealField = revealOnMount('input');
    function Rename() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button onClick={() => setOpen(true)}>Rename</button>
          {open && (
            <form ref={revealField}>
              <input aria-label="Trip name" onFocus={() => order.push('focus')} />
            </form>
          )}
        </div>
      );
    }
    render(<Rename />);
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(order).toEqual(['scroll {"behavior":"auto","block":"nearest"}', 'focus']);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Trip name' }));
  });

  it('brings an already-open prompt back when its opener is tapped again', async () => {
    reducedMotion(false);
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    function Again() {
      const [taps, setTaps] = useState(0);
      return (
        <div>
          <button onClick={() => setTaps((n) => n + 1)}>Back</button>
          <button>Elsewhere</button>
          {taps > 0 && (
            <div key={taps} role="alert" ref={reveal}>
              <button>Keep editing</button>
            </div>
          )}
        </div>
      );
    }
    render(<Again />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
  });
});
