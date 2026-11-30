// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QuickSetupBar } from './QuickSetupBar';

afterEach(cleanup);

describe('QuickSetupBar', () => {
  it('previews parsed chips and applies on click or Enter', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<QuickSetupBar onApply={onApply} />);

    const input = screen.getByRole('textbox', { name: 'Quick round setup' });
    await user.type(input, 'Alex, Ben at Pebble Beach, $5 skins');

    expect(screen.getByText('Alex, Ben')).toBeTruthy();
    expect(screen.getByText('Pebble Beach')).toBeTruthy();
    expect(screen.getByText('$5 Skins')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toMatchObject({
      players: ['Alex', 'Ben'],
      course: 'Pebble Beach',
      games: ['skins'],
      stakes: { skins: 5 },
    });
    expect(screen.getByRole('status').textContent).toContain('Filled:');
  });

  it('captures multi-segment voice dictation continuously and stops cleanly on second tap', async () => {
    const user = userEvent.setup();
    const stop = vi.fn();
    const instances: FakeSpeechRecognition[] = [];

    class FakeSpeechRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null = null;
      onerror: ((e: { error?: string }) => void) | null = null;
      onend: (() => void) | null = null;
      constructor() {
        instances.push(this);
      }
      start() {}
      stop() {
        stop();
        this.onend?.();
      }
      abort() {
        this.onend?.();
      }
    }

    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: FakeSpeechRecognition,
    });

    try {
      render(<QuickSetupBar onApply={vi.fn()} />);

      await user.click(screen.getByRole('button', { name: 'Voice round setup' }));
      const rec = instances[0];
      expect(rec).toBeTruthy();
      expect(rec.continuous).toBe(true);
      expect(rec.interimResults).toBe(true);

      // Simulate two speech segments separated by a pause
      act(() => {
        rec.onresult?.({
          results: [
            { 0: { transcript: 'Me Alex Ben and Dan' } },
            { 0: { transcript: 'at Pebble Beach five dollar skins' } },
          ],
        });
      });

      await user.click(screen.getByRole('button', { name: 'Stop voice setup' }));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(screen.getByText('4 players')).toBeTruthy();
      expect(screen.getByText('Pebble Beach')).toBeTruthy();
      expect(screen.getByText('$5 Skins')).toBeTruthy();
    } finally {
      delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
    }
  });
});
