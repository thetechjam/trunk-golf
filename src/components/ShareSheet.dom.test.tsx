// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShareSheet } from './ShareSheet';
import { sendLink } from '../shareTarget';
import { makeRound } from '../games/testFixtures';

vi.mock('../shareCard', () => ({
  renderShareCard: vi.fn(),
}));
vi.mock('../scorecardCard', () => ({
  renderScorecardCard: vi.fn(),
}));

import { renderShareCard } from '../shareCard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ShareSheet navigator.share payloads', () => {
  it('shares the scoreboard image with the Trunk link beside it and no title', async () => {
    const user = userEvent.setup();
    vi.mocked(renderShareCard).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    render(
      <ShareSheet
        round={{ ...makeRound(), course: 'Pebble Beach', status: 'finished' }}
        summary="Al won"
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Share Scoreboard' }));
    expect(share).toHaveBeenCalledTimes(1);
    const payload = share.mock.calls[0][0] as ShareData;
    expect(payload.files).toHaveLength(1);
    expect(payload.title).toBeUndefined();
    // The picture's own "TRUNK.GOLF" line cannot be tapped; this can.
    expect(payload.text).toBe('Scored with Trunk · https://trunk.golf');
  });

  it('sends the picture alone where the target will not take text with a file', async () => {
    const user = userEvent.setup();
    vi.mocked(renderShareCard).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn((data: ShareData) => !data.text);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    render(
      <ShareSheet
        round={{ ...makeRound(), course: 'Pebble Beach', status: 'finished' }}
        summary="Al won"
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Share Scoreboard' }));
    const payload = share.mock.calls[0][0] as ShareData;
    expect(payload.files).toHaveLength(1);
    expect(payload.text).toBeUndefined();
  });

  it('falls back to sharing only the summary text with no boilerplate title', async () => {
    const user = userEvent.setup();
    vi.mocked(renderShareCard).mockRejectedValue(new Error('canvas failed'));
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    render(
      <ShareSheet
        round={{ ...makeRound(), course: 'Pebble Beach', status: 'finished' }}
        summary="Al won"
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Share Scoreboard' }));
    expect(share).toHaveBeenCalledWith({ text: 'Al won' });
  });

  it('sendLink shares only the URL without prepending title or text', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    const copied = await sendLink('https://trunk.golf/#r=ABC');
    expect(copied).toBe(false);
    expect(share).toHaveBeenCalledWith({ url: 'https://trunk.golf/#r=ABC' });
  });

  it('copies the plain-text summary directly from the sheet', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <ShareSheet
        round={{ ...makeRound(), course: 'Pebble Beach', status: 'finished' }}
        summary="Pebble Beach — Al won"
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Copy text summary' }));
    expect(writeText).toHaveBeenCalledWith('Pebble Beach — Al won');
    expect(screen.getByRole('button', { name: 'Copied text summary' })).toBeTruthy();
  });

  it('switches between Scoreboard, Receipt, and Scorecard formats with live preview', async () => {
    const user = userEvent.setup();
    vi.mocked(renderShareCard).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });

    render(
      <ShareSheet
        round={{ ...makeRound(), course: 'Pebble Beach', status: 'finished' }}
        summary="Al won"
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Receipt' }));
    await user.click(screen.getByRole('button', { name: 'Share Receipt' }));
    expect(renderShareCard).toHaveBeenCalledWith(expect.anything(), 'receipt');
  });

  it('supports keyboard tab navigation with tabpanel/aria-controls and reports clipboard errors', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });

    render(
      <ShareSheet
        round={{ ...makeRound(), course: 'Pebble Beach', status: 'finished' }}
        summary="Al won"
        onClose={() => {}}
      />
    );

    const recapTab = screen.getByRole('tab', { name: 'Image & Text' });
    const linkTab = screen.getByRole('tab', { name: 'Send Round' });
    expect(recapTab.getAttribute('aria-controls')).toBe(
      screen.getByRole('tabpanel').getAttribute('id')
    );

    await user.click(screen.getByRole('button', { name: 'Copy text summary' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Couldn’t copy to clipboard/);

    recapTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(linkTab);
    expect(linkTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(linkTab.id);
  });
});
