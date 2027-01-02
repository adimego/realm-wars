import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccountModal, syncLabel } from '../src/ui/AccountModal';
import type { CloudSaveManager, CloudSnapshot } from '../src/game/save/cloudSave';

const local = { lordName: 'Alder', castleLevel: 5, savedAt: 1_800_000_000_000 };
const cloud = { lordName: 'Alder', castleLevel: 6, savedAt: 1_800_000_600_000 };

function render(conflict: boolean) {
  const snapshot = {
    ready: true, user: { id: 'u1', email: 'player@example.com' }, status: 'saved',
    lastSyncedAt: cloud.savedAt, cloudInfo: cloud, conflict: conflict ? { local, cloud } : null,
    pendingEmail: null, busy: false, message: null, error: null,
  } as unknown as CloudSnapshot;
  const manager = { subscribe: () => () => {}, getSnapshot: () => snapshot } as unknown as CloudSaveManager;
  return { snapshot, html: renderToStaticMarkup(createElement(AccountModal, { manager, close: vi.fn(), localSummary: () => local })) };
}

describe('Solo save labels', () => {
  it('explains that a save conflict only affects Solo', () => {
    const { html } = render(true);
    expect(html).toContain('Which Solo save do you want to keep?');
    expect(html).toContain('Solo save on this device');
    expect(html).toContain('Solo cloud save');
    expect(html).toContain("This only affects your Solo kingdom. Your Multiplayer lord is saved on the server and isn");
    expect(html).toContain('Use Cloud Save');
    expect(html).toContain('Use Device Save');
  });

  it('labels saved account progress as Solo', () => {
    const { html, snapshot } = render(false);
    expect(html).toContain('Account &amp; Solo Cloud Save');
    expect(html).toContain('Solo save on this device');
    expect(html).toContain('Solo cloud save');
    expect(syncLabel(snapshot)).toContain('Solo cloud save synced');
  });
});
