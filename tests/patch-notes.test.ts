import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PATCH_NOTES, PATCH_NOTE_GROUPS } from '../src/game/config/patchNotes';
import { Updates } from '../src/ui/Updates';

describe('patch notes', () => {
  it('exist and contain release details and notes', () => {
    expect(PATCH_NOTES.length).toBeGreaterThan(0);
    expect(new Set(PATCH_NOTES.map((r) => r.id)).size).toBe(PATCH_NOTES.length);
    for (const release of PATCH_NOTES) {
      expect(release.id.trim()).not.toBe('');
      expect(release.name.trim()).not.toBe('');
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(release.date + 'T00:00:00Z').toISOString().slice(0, 10)).toBe(release.date);
      const items = PATCH_NOTE_GROUPS.flatMap((group) => release.notes[group] ?? []);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) expect(item.trim()).not.toBe('');
    }
  });

  it('lists the newest release first', () => {
    for (let i = 1; i < PATCH_NOTES.length; i++) {
      expect(PATCH_NOTES[0].date >= PATCH_NOTES[i].date).toBe(true);
      expect(PATCH_NOTES[i - 1].date >= PATCH_NOTES[i].date).toBe(true);
    }
  });

  it('expands only the latest release by default', () => {
    const html = renderToStaticMarkup(createElement(Updates));
    const tags = html.match(/<details[^>]*>/g) ?? [];
    expect(tags.length).toBe(PATCH_NOTES.length);
    expect(tags.map((tag) => tag.includes('open'))).toEqual(PATCH_NOTES.map((_, i) => i === 0));
    expect(html).toContain(PATCH_NOTES[0].name.replace(/&/g, '&amp;'));
  });
});
