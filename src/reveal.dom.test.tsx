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
});
