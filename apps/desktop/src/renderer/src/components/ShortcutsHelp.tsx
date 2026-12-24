import type { ReactNode } from 'react';
import { useUi } from '../store/ui';
import { Modal } from './ui';

interface ShortcutEntry {
  keys: string;
  action: string;
}

const SHORTCUT_GROUPS: ReadonlyArray<{ title: string; entries: readonly ShortcutEntry[] }> = [
  {
    title: 'Playback',
    entries: [
      { keys: 'Space', action: 'Play / pause' },
      { keys: '← / →', action: 'Seek back / forward 5 seconds' },
      { keys: 'Shift + ← / →', action: 'Seek back / forward 30 seconds' },
      { keys: 'Ctrl/Cmd + ← / →', action: 'Previous / next track' },
      { keys: 'Alt + ↑ / ↓', action: 'Volume up / down 5%' },
      { keys: 'Alt + Shift + ↑ / ↓', action: 'Volume up / down 1%' },
      { keys: 'M', action: 'Mute / unmute' },
      { keys: 'Media keys', action: 'Play / pause, next, previous, stop' },
      { keys: 'OS media controls', action: 'Play, pause, stop, next, previous, seek' },
    ],
  },
  {
    title: 'Rows and selection',
    entries: [
      { keys: 'Enter', action: 'Play focused row or activate control' },
      { keys: 'Shift + Enter', action: 'Play next' },
      { keys: 'Ctrl/Cmd + Enter', action: 'Add to queue' },
      { keys: '↑ / ↓', action: 'Move row focus' },
      { keys: 'Home / End', action: 'First / last row' },
      { keys: 'PgUp / PgDn', action: 'Move 14 rows' },
      { keys: 'Shift + Space / Ctrl/Cmd + Space', action: 'Toggle focused row in selection' },
      { keys: 'Ctrl/Cmd + A', action: 'Select all loaded rows' },
      { keys: 'Ctrl/Cmd + Click', action: 'Toggle one row in selection' },
      { keys: 'Delete', action: 'Remove selected rows from library' },
      { keys: 'Alt + ↑ / ↓ (focused queue row)', action: 'Reorder the queue' },
    ],
  },
  {
    title: 'Navigation',
    entries: [
      { keys: '/', action: 'Focus search and select its query' },
      { keys: 'Ctrl/Cmd + K', action: 'Open or close the command palette' },
      { keys: 'U', action: 'Open or close the importer drawer' },
      { keys: 'Q', action: 'Open or close the Now Playing overlay and queue' },
      { keys: 'Esc', action: 'Clear search or selection, else close the overlay' },
      { keys: '?', action: 'Open or close keyboard shortcuts' },
      { keys: 'Tab / Shift + Tab', action: 'Move focus; trapped inside overlays' },
    ],
  },
];

/** `?` help sheet; one help entry from Settings too (`design/DESIGN.md` §6.1, §8.2). */
export function ShortcutsHelp(): ReactNode {
  const helpOpen = useUi((state) => state.helpOpen);
  const closeHelp = useUi((state) => state.closeHelp);
  if (!helpOpen) return null;

  return (
    <Modal title="Keyboard shortcuts" onClose={closeHelp} wide>
      <div className="shortcut-groups">
        {SHORTCUT_GROUPS.map((group, groupIndex) => (
          <section
            className="shortcut-group"
            key={group.title}
            aria-labelledby={`shortcut-group-${groupIndex}`}
          >
            <h3 id={`shortcut-group-${groupIndex}`} className="t-label-xs">
              {group.title}
            </h3>
            <dl className="shortcut-list">
              {group.entries.map((entry) => (
                <div className="shortcut-row" key={`${group.title}-${entry.keys}`}>
                  <dt>
                    <span className="kbd">{entry.keys}</span>
                  </dt>
                  <dd>{entry.action}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
