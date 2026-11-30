// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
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
});
