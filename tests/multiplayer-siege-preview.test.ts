import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newGame } from '../src/game/sim/engine';
import { startPalacePreview, advancePalacePreview } from '../src/game/sim/kingdom';
import {
  createMultiplayerWorld, joinMultiplayerWorld, applyPlayerCommand, projectStateForPlayer,
  serializeMultiplayerWorld, deserializeMultiplayerWorld, PALACE_PREVIEW_DISABLED,
  type MultiplayerWorld, type PlayerCommand,
} from '../src/game/sim/multiplayer';
import { PalacePreviewSettings } from '../src/ui/Kingdom';
import { MultiplayerRealmServer, type ClientSocket } from '../server/handler';

const FRI = new Date(2026, 11, 25, 12, 0, 0).getTime();

describe('Sunday Siege preview is Solo-only', () => {
  it('hides the start and advance controls in multiplayer and keeps them in Solo', () => {
    const solo = newGame(FRI, 3);
    const w = createMultiplayerWorld(3, FRI);
    joinMultiplayerWorld(w, { userId: 'alice' });
    const view = projectStateForPlayer(w, 'alice');
    const render = (s: typeof solo, multiplayer = false) =>
      renderToStaticMarkup(createElement(PalacePreviewSettings, { s, now: FRI, act: () => null, multiplayer }));

    expect(render(solo)).toContain('Start Sunday Siege Now');
    expect(render(solo, true)).toBe('');
    expect(render(view)).toBe('');

    expect(startPalacePreview(solo, FRI)).toBeNull();
    expect(render(solo)).toContain('Advance Phase');
    expect(render(solo, true)).toBe('');
    expect(advancePalacePreview(solo, FRI)).toBeNull();
  });

  it('rejects manual siege commands on the server and in the shared simulation', async () => {
    let w = createMultiplayerWorld(3, FRI);
    joinMultiplayerWorld(w, { userId: 'alice' });
    // Older snapshots did not carry the multiplayer marker.
    delete w.state.multiplayer;
    w = deserializeMultiplayerWorld(serializeMultiplayerWorld(w));
    expect(w.state.multiplayer).toBe(true);

    const server = await MultiplayerRealmServer.boot({
      store: { loadWorld: async () => w, saveWorld: async (_world: MultiplayerWorld) => {} },
      verifier: { verifyToken: async () => ({ userId: 'alice', email: null }) },
      authTimeoutMs: 0, now: () => FRI,
    });
    const sent: Record<string, unknown>[] = [];
    const sock: ClientSocket = { readyState: 1, send: (d) => { sent.push(JSON.parse(d)); }, close() {} };
    server.handleConnect(sock);
    await server.handleRawMessage(sock, JSON.stringify({ type: 'auth', token: 'good' }));

    const before = structuredClone(w.state.kingdom!.event);
    for (const type of ['start_palace_preview', 'advance_palace_preview', 'startPalacePreview', 'advancePalacePreview', 'start_sunday_siege']) {
      expect(applyPlayerCommand(w, 'alice', { type } as unknown as PlayerCommand)).toEqual({ ok: false, error: PALACE_PREVIEW_DISABLED });
      sent.length = 0;
      await server.handleRawMessage(sock, JSON.stringify({ type: 'command', id: 'x', command: { type } }));
      expect(sent).toContainEqual({ type: 'error', code: 'BAD_MESSAGE', error: PALACE_PREVIEW_DISABLED });
    }
    expect(startPalacePreview(w.state, FRI)).toContain('only available in Solo');
    expect(advancePalacePreview(w.state, FRI)).toContain('only available in Solo');
    expect(w.state.kingdom!.event).toEqual(before);
  });
});
