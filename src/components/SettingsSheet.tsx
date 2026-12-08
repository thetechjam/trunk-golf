import { useEffect, useRef, useState } from 'react';
import type { Theme } from '../storage';
import type { Round } from '../types';
import {
  getCashAppTags,
  getSettings,
  getVenmoHandles,
  listRounds,
  saveCashAppTag,
  saveSettings,
  saveVenmoHandle,
  SETTINGS_KEY,
} from '../storage';
import { buildRoster } from '../roster';
import { nameKey } from '../people';
import { notSavedReason } from '../notSaved';
import { describeStorage, persistenceStatus } from '../persistence';
import { storageRisk } from '../platform';
import { applyTheme } from '../theme';
import { Sheet } from './Sheet';
import { FeedbackForm } from './FeedbackForm';
import { HelpSheet } from './HelpSheet';
import { BackupRows } from './BackupRows';
import { clearQueue, listQueue, QUEUE_KEY } from '../feedback';
import { eraseEverything } from '../erase';
import { tipJarUrl } from '../tipJar';
import { isNative } from '../native';

/**
 * The two things a bug report from a phone needs and a screenshot cannot show.
 *
 * Which build is running, because on an installed app the version in
 * package.json only moves when someone bumps it, and "did my phone take the
 * update?" is the first question worth asking about any report.
 *
 * And whether anything on the screen behind this sheet is wider than the screen
 * itself, because that is invisible in a screenshot unless you know the
 * device's width and are willing to count pixels. A clipped toolbar was
 * reported, fixed, and reported again from a screenshot byte-identical to the
 * first — with no way to tell whether the fix had arrived or had not worked.
 * One number settles it: 0 means the layout is sound and the clipping is
 * something else; anything above 0 is the overflow, in CSS pixels.
 */
function readLayout(): string {
  const app = document.querySelector('.app');
  const screen = document.querySelector('.screen');
  const vw = Math.round(window.innerWidth);
  const appW = app ? Math.round(app.getBoundingClientRect().width) : 0;
  if (!screen) return `${vw} · ${appW}`;

  const box = screen.getBoundingClientRect();
  // Against the content edge, not the border edge: a row that overflows into
  // the screen's own padding is already wrong, and is the shape of the bug
  // this is here to catch.
  const contentRight = box.right - parseFloat(getComputedStyle(screen).paddingRight || '0');
  let over = 0;
  for (const child of screen.children) {
    // In-flow rows only. This sheet is itself a child of the screen it is
    // measuring, and it is a fixed, full-bleed dialog — counting it would
    // report 16px of overflow on every healthy screen in the app, which is
    // exactly the kind of number that gets ignored when it matters.
    const position = getComputedStyle(child).position;
    if (position === 'fixed' || position === 'absolute') continue;
    over = Math.max(over, child.getBoundingClientRect().right - contentRight);
    // And what the row's own box does not admit to. A row whose width is
    // clamped still paints its contents wherever they land, so the first
    // version of this reported a clean 402 · 402 · 402 for a toolbar whose
    // last button was sitting 26px off the side of the phone. scrollWidth
    // counts what was painted; the rectangle above only counts what was
    // promised.
    over = Math.max(over, child.scrollWidth - child.clientWidth);
  }
  const rounded = Math.round(over);
  return `${vw} · ${appW} · ${Math.round(box.width)}${rounded > 0 ? ` · +${rounded}` : ''}`;
}

const THEMES: { id: Theme; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

interface Props {
  onClose: () => void;
  screen: string;
  round?: Round;
  initialView?: 'settings' | 'help';
  /** Offered only mid-round, and only when there is a round to hand over. */
  onHandOver?: () => void;
  /** Called after a restore changed what is stored, or a backup moved the last-backup mark, so the screen behind can re-read it. */
  onDataChanged?: () => void;
}

export function SettingsSheet({
  onClose,
  screen,
  round,
  initialView = 'settings',
  onHandOver,
  onDataChanged,
}: Props) {
  const [view, setView] = useState<'settings' | 'feedback' | 'help' | 'venmo'>(initialView);
  const [queued, setQueued] = useState(() => listQueue().length);
  const [s, setS] = useState(getSettings);
  const [handles, setHandles] = useState<Record<string, string>>(getVenmoHandles);
  const [cashTags, setCashTags] = useState<Record<string, string>>(getCashAppTags);
  const [newName, setNewName] = useState('');
  const [newHandle, setNewHandle] = useState('');
  const [newCashTag, setNewCashTag] = useState('');
  // Read once the sheet is up, so the screen behind it is the one measured.
  const [layout, setLayout] = useState('');
  useEffect(() => setLayout(readLayout()), []);
  // Neither of these changes while the sheet is open, so they are read once
  // rather than on every render.
  const tipJar = isNative() ? null : tipJarUrl();

  // Refresh the count whenever we land back on the settings list — e.g. after
  // sending (or failing to send) a report in the feedback view.
  useEffect(() => {
    if (view === 'settings') setQueued(listQueue().length);
  }, [view]);

  // A setting or a clear the phone refused, and why. The change still takes
  // effect for this session — a theme that does not repaint until relaunch
  // would look broken — but the sheet says it will not be remembered.
  const [notKept, setNotKept] = useState<string | null>(null);

  // Every change made here that the phone refused, merged. `saveSettings`
  // starts from what is stored, so without these the next toggle that did
  // save would quietly undo them on screen — a refused theme, then a glare
  // toggle that stores, used to snap the theme back. Carried as changes
  // rather than the whole of `s`, because the feedback view in this same
  // sheet stores the reporter's name, and `s` has not seen it.
  const unsaved = useRef<Partial<typeof s>>({});

  const set = (patch: Partial<typeof s>) => {
    const wanted = { ...unsaved.current, ...patch };
    const saved = saveSettings(wanted);
    // Stored: everything on screen is now remembered. Refused: all of it is
    // still waiting for the next write that lands.
    unsaved.current = saved ? {} : wanted;
    const next = saved ?? { ...s, ...patch };
    setNotKept(
      saved
        ? null
        : `That setting is on for now but won’t be remembered. ${notSavedReason(SETTINGS_KEY)}`
    );
    setS(next);
    applyTheme(next.theme, next.glare);
  };

  const clearReports = () => {
    if (!clearQueue()) {
      setNotKept(
        `The waiting reports weren’t cleared. ${notSavedReason(QUEUE_KEY, true)}`
      );
      setQueued(listQueue().length);
      return;
    }
    setNotKept(null);
    setQueued(0);
  };

  // Two taps, as Rounds → Select → Delete: the first shows what goes, the
  // second does it. Dismissing the sheet disarms it, so a tap that was meant
  // for Close can never be the second one.
  const [erasing, setErasing] = useState(false);
  // True when some key could not be removed. The screen says so instead of
  // reloading into what looks like a fresh start with data still on it.
  const [eraseFailed, setEraseFailed] = useState(false);
  // While the deletes are in flight. On native they only answer later, and a
  // second tap in that gap would start a second wipe over the first.
  const [wiping, setWiping] = useState(false);
  // The wipe is the last thing in a sheet that scrolls, so the armed copy and
  // its two buttons grow downward, out of sight below the sheet's edge. Bring
  // them into view once they are in the DOM. Only on arming: standing down
  // shrinks the section, and there is nothing to chase.
  const eraseSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (erasing) eraseSection.current?.scrollIntoView({ block: 'nearest' });
  }, [erasing]);
  const erase = async () => {
    if (wiping) return;
    setWiping(true);
    // Waited for, so a delete the phone refuses later — which is the only way
    // native refuses one — still lands here and not on a "fresh start".
    const failed = await eraseEverything();
    setWiping(false);
    if (failed.length > 0) {
      setEraseFailed(true);
      return;
    }
    // A reload rather than unwinding state in place. This sheet opens from
    // four screens, and the round being played lives in App's state: closing
    // the sheet with it still there would write it straight back on the next
    // score, and Setup's half-filled form and the painted theme would carry
    // on as if nothing had happened. A reload lands on Home with nothing
    // loaded (see the registerType note in vite.config.ts), which is the
    // first launch this is meant to be.
    window.location.reload();
  };

  const savedHandleCount = new Set([...Object.keys(handles), ...Object.keys(cashTags)]).size;
  const venmoPeople = (() => {
    if (view !== 'venmo') return [] as { key: string; name: string }[];
    const seen = new Map<string, string>();
    for (const entry of buildRoster(listRounds())) {
      const k = nameKey(entry.name);
      if (k && !seen.has(k)) seen.set(k, entry.name);
    }
    for (const k of [...Object.keys(handles), ...Object.keys(cashTags)]) {
      if (!seen.has(k)) seen.set(k, k);
    }
    return [...seen.entries()].map(([key, name]) => ({ key, name }));
  })();

  const commitHandle = (playerName: string, raw: string) => {
    const saved = saveVenmoHandle(playerName, raw);
    if (saved) {
      setHandles(saved);
      setS(getSettings());
      setNotKept(null);
    } else {
      setNotKept(`That handle was not kept. ${notSavedReason(SETTINGS_KEY)}`);
    }
  };

  const commitCashTag = (playerName: string, raw: string) => {
    const saved = saveCashAppTag(playerName, raw);
    if (saved) {
      setCashTags(saved);
      setS(getSettings());
      setNotKept(null);
    } else {
      setNotKept(`That Cash App tag was not kept. ${notSavedReason(SETTINGS_KEY)}`);
    }
  };

  return (
    <Sheet
      title={
        view === 'feedback'
          ? 'Send feedback'
          : view === 'help'
            ? 'How to Play'
            : view === 'venmo'
              ? 'Venmo handles'
              : 'Settings'
      }
      onClose={onClose}
      // Held open while the deletes are in flight, as Cancel is: closed
      // early, a refusal that lands afterwards would only reach the log, and
      // the app would look empty with that data still on the phone.
      locked={wiping}
    >
      {view === 'feedback' ? (
        <FeedbackForm screen={screen} round={round} onBack={() => setView('settings')} />
      ) : view === 'help' ? (
        <HelpSheet onBack={() => setView('settings')} />
      ) : view === 'venmo' ? (
        <div className="venmo-settings">
          <button className="btn-ghost fb-back" onClick={() => setView('settings')}>
            ‹ Settings
          </button>
          {notKept && (
            <div className="unsaved" role="alert">
              <strong>Not saved.</strong> {notKept}
            </div>
          )}
          <p className="set-hint">
            Save a buddy’s Venmo username or Cash App $cashtag so pay links pre-fill the recipient.
            Stored only on this phone.
          </p>
          {venmoPeople.length > 0 && (
            <div className="venmo-settings-list">
              {venmoPeople.map((p) => (
                <div key={p.key} className="venmo-row">
                  <span className="venmo-name">{p.name}</span>
                  <div className="venmo-inputs">
                    <input
                      className="venmo-input"
                      type="text"
                      inputMode="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="@venmo"
                      defaultValue={handles[p.key] ? `@${handles[p.key]}` : ''}
                      aria-label={`Venmo handle for ${p.name}`}
                      onBlur={(e) => commitHandle(p.name, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitHandle(p.name, (e.target as HTMLInputElement).value);
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                    />
                    <input
                      className="venmo-input"
                      type="text"
                      inputMode="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="$cashtag"
                      defaultValue={cashTags[p.key] ? `$${cashTags[p.key]}` : ''}
                      aria-label={`Cash App tag for ${p.name}`}
                      onBlur={(e) => commitCashTag(p.name, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitCashTag(p.name, (e.target as HTMLInputElement).value);
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
          <form
            className="venmo-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim() || (!newHandle.trim() && !newCashTag.trim())) return;
              if (newHandle.trim()) commitHandle(newName.trim(), newHandle);
              if (newCashTag.trim()) commitCashTag(newName.trim(), newCashTag);
              setNewName('');
              setNewHandle('');
              setNewCashTag('');
            }}
          >
            <input
              type="text"
              placeholder="Player name"
              aria-label="New Venmo player name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="@venmo"
              aria-label="New Venmo handle"
              value={newHandle}
              onChange={(e) => setNewHandle(e.target.value)}
            />
            <input
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="$cashtag"
              aria-label="New Cash App tag"
              value={newCashTag}
              onChange={(e) => setNewCashTag(e.target.value)}
            />
            <button
              type="submit"
              className="btn-secondary"
              disabled={!newName.trim() || (!newHandle.trim() && !newCashTag.trim())}
            >
              Add
            </button>
          </form>
        </div>
      ) : (
        <>
          {notKept && (
            <div className="unsaved" role="alert">
              <strong>Not saved.</strong> {notKept}
            </div>
          )}
          <div className="set-group">
            <div className="set-label">Appearance</div>
            <div className="seg">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  className={`seg-btn${s.theme === t.id ? ' active' : ''}`}
                  onClick={() => set({ theme: t.id })}
                  disabled={s.glare}
                  aria-pressed={s.theme === t.id}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {/* Without this, picking Dark under Glare appears to do nothing. */}
            {s.glare && (
              <button className="set-override" onClick={() => set({ glare: false })}>
                Glare mode is overriding this — tap to turn off
              </button>
            )}
          </div>

          <label className="set-row">
            <span>
              <span className="set-label">Glare mode</span>
              <span className="set-hint">Max contrast for direct sun</span>
            </span>
            <input
              className="switch"
              type="checkbox"
              role="switch"
              checked={s.glare}
              onChange={(e) => set({ glare: e.target.checked })}
            />
          </label>

          <label className="set-row">
            <span>
              <span className="set-label">Keep screen awake</span>
              <span className="set-hint">While scoring a round</span>
            </span>
            <input
              className="switch"
              type="checkbox"
              role="switch"
              checked={s.keepAwake}
              onChange={(e) => set({ keepAwake: e.target.checked })}
            />
          </label>

          <label className="set-row">
            <span>
              <span className="set-label">Haptics</span>
              <span className="set-hint">Vibrate on presses and score flips</span>
            </span>
            <input
              className="switch"
              type="checkbox"
              role="switch"
              checked={s.haptics}
              onChange={(e) => set({ haptics: e.target.checked })}
            />
          </label>

          {onHandOver && (
            <button className="set-row set-action" onClick={onHandOver}>
              <span>
                <span className="set-label">Hand over scoring</span>
                <span className="set-hint">
                  Send the card to another phone so they can carry on
                </span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          )}

          <BackupRows onRestored={onDataChanged} onBackedUp={onDataChanged} />

          {/* Undoes "Don't remind me" on the backup card. Turning it back on
              starts the "Not now" count over; Home re-picks what it shows. */}
          <label className="set-row">
            <span>
              <span className="set-label">Backup reminders</span>
              <span className="set-hint">Remind me when rounds aren’t backed up</span>
            </span>
            <input
              className="switch"
              type="checkbox"
              role="switch"
              checked={!s.backupRemindersOff}
              onChange={(e) => {
                set({ backupRemindersOff: !e.target.checked, backupNudgeSnoozeCount: 0 });
                onDataChanged?.();
              }}
            />
          </label>

          <button className="set-row set-action" onClick={() => setView('venmo')}>
            <span>
              <span className="set-label">Venmo handles &amp; Cash App</span>
              <span className="set-hint">
                {savedHandleCount > 0
                  ? `${savedHandleCount} saved on this phone`
                  : 'Pre-fill recipients on Venmo and Cash App links'}
              </span>
            </span>
            <span aria-hidden="true">›</span>
          </button>

          <button className="set-row set-action" onClick={() => setView('help')}>
            <span>
              <span className="set-label">How to Play</span>
              <span className="set-hint">Scoring, games, and league rules</span>
            </span>
            <span aria-hidden="true">›</span>
          </button>

          <button className="set-row set-action" onClick={() => setView('feedback')}>
            <span>
              <span className="set-label">Send feedback</span>
              <span className="set-hint">
                {queued > 0
                  ? `${queued} report${queued === 1 ? '' : 's'} waiting to send`
                  : 'Report a bug or suggest an idea'}
              </span>
            </span>
            <span aria-hidden="true">›</span>
          </button>
          {queued > 0 && (
            <button type="button" className="set-clear-queue" onClick={clearReports}>
              Clear waiting reports
            </button>
          )}

          {/* Last row before the version numbers, which is where a thing the
              app wants belongs — under everything the app is for. The wipe
              is kept on the far side of the version block, away from it.

              Two gates, and both can turn it off. `tipJarUrl()` is null when
              there is no handle, because a jar that 404s is worse than none.
              And it stays off in the native shell: Apple treats a link out to
              a tip page as a purchase route around IAP, and a row worth a few
              coffees is not worth a rejected build. The website is where the
              coffee is. */}
          {tipJar && (
            <a
              className="set-row set-action"
              href={tipJar}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>
                <span className="set-label">Buy me a coffee</span>
                <span className="set-hint">
                  Trunk is free, with no ads and no account. Tips keep it that way.
                </span>
              </span>
              <span aria-hidden="true">↗</span>
            </a>
          )}

          <div className="about">
            <div className="about-title">
              Trunk <span className="about-ver">v{__APP_VERSION__}</span>
            </div>
            <div className="about-line">Build {__BUILD_STAMP__}</div>
            <div className="about-line">Layout {layout}</div>
            {/* Whether the browser agreed to keep the storage, and whether that
                is enough where Trunk is running — see persistence.ts. */}
            {!isNative() && (
              <div className="about-line">{describeStorage(persistenceStatus(), storageRisk())}</div>
            )}
            <div className="about-line">Created by Jesse Morrison</div>
            <div className="about-line">PolyForm Noncommercial License 1.0.0</div>
            {/* A static page, so it opens even when the app cannot: what is
                stored, what leaves the phone, and how to delete it. */}
            <a className="about-line" href="/privacy.html" target="_blank" rel="noopener noreferrer">
              Privacy — what Trunk keeps and what leaves your phone
            </a>
          </div>

          {/* The wipe the privacy page points at. Last thing in the sheet, under
              the version block and behind its own rule, so it sits beside
              nothing that gets tapped in passing — and above all not beside
              the one row that asks for something. */}
          <div className="set-erase set-danger" ref={eraseSection}>
            {eraseFailed ? (
              <>
                <p className="set-erase-copy" role="alert">
                  Trunk couldn’t erase everything — some of your data is still on this phone. Close
                  Trunk completely, open it again, and erase again.
                </p>
                <div className="set-erase-actions">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => window.location.reload()}
                  >
                    Reload Trunk
                  </button>
                </div>
              </>
            ) : erasing ? (
              <>
                <p className="set-erase-copy" role="alert">
                  This erases every round, saved course, player name, feedback waiting to send
                  and setting on this phone, and there is no undo. Back up first if you want to
                  keep any of it.
                </p>
                <div className="set-erase-actions">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setErasing(false)}
                    disabled={wiping}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => void erase()}
                    disabled={wiping}
                  >
                    Erase everything for good
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="btn-danger" onClick={() => setErasing(true)}>
                Erase everything
              </button>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}
