import { Sheet } from './Sheet';

/**
 * What a sheet whose file a newer build deleted shows instead, when reloading
 * into that build would lose what is on the screen under it (New Round half
 * filled in, a round sent by link and not kept). The screen stays as it is;
 * the sheet says why it cannot open. It ships with the first screen, so it is
 * there when the sheet's own file is not.
 */
export function StaleSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Trunk was updated" onClose={onClose}>
      <p className="send-note">
        Trunk was updated in another tab, and this part of it cannot load here. What you have on
        screen is kept. Finish it, then close Trunk and open it again to use this.
      </p>
    </Sheet>
  );
}
