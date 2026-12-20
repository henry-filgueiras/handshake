/**
 * Keylight: the affordances shown agree with what the keys do (acceptance 9),
 * because both are read from one place.
 */
import { describe, expect, it } from 'vitest';
import { bindingKind, keyCap, KeyLayout, Keylight, strokeName, type Command } from '../src/keys/keylight';

function rig(): { keys: Keylight; state: { contexts: string[]; playing: boolean; canBranch: boolean; ran: string[]; now: number } } {
  const state = { contexts: ['play', 'session'], playing: false, canBranch: false, ran: [] as string[], now: 0 };
  const keys = new Keylight(() => state.contexts, () => state.now);
  const cmd = (c: Omit<Command, 'run' | 'group'> & { run?: () => void }): Command => ({ group: 'g', run: () => state.ran.push(c.id), ...c });
  keys.register([
    cmd({ id: 'mark', label: 'mark', keys: ['m'], context: 'play' }),
    cmd({ id: 'ghost.play', label: () => (state.playing ? 'pause' : 'play'), keys: ['Space'], context: 'ghost', run: () => { state.playing = !state.playing; state.ran.push('ghost.play'); } }),
    cmd({ id: 'session.play', label: 'play', keys: ['Space'], context: 'session' }),
    cmd({ id: 'session.branch', label: 'branch', keys: ['b'], context: 'session', when: () => (state.canBranch ? { ok: true } : { ok: false, reason: 'nothing to branch from' }) }),
    cmd({ id: 'session.back', label: 'back', keys: ['ArrowLeft'], context: 'session', repeat: true }),
    cmd({ id: 'session.start', label: 'start', keys: ['Shift+ArrowLeft'], context: 'session' }),
    cmd({ id: 'help', label: 'keys', keys: ['?'], context: 'play' }),
  ]);
  return { keys, state };
}

describe('keylight: naming keys', () => {
  it('names letters and named keys with Shift explicit, punctuation by the character produced', () => {
    expect(strokeName({ key: 'M' })).toBe('m');
    expect(strokeName({ key: 'G', shift: true })).toBe('Shift+g');
    expect(strokeName({ key: ' ' })).toBe('Space');
    expect(strokeName({ key: 'ArrowLeft', shift: true })).toBe('Shift+ArrowLeft');
    expect(strokeName({ key: '?', shift: true })).toBe('?');
    expect(strokeName({ key: '[' })).toBe('[');
    expect(keyCap('Shift+ArrowLeft')).toBe('⇧←');
    expect(keyCap('Space')).toBe('space');
    expect(keyCap('m')).toBe('M');
  });
});

describe('keylight: one availability model', () => {
  it('for every present command and every binding, the key does exactly what the listing says (acceptance 9)', () => {
    for (const contexts of [['play'], ['play', 'session'], ['play', 'session', 'ghost'], ['play', 'ghost'], []]) {
      for (const canBranch of [false, true]) {
        const { keys, state } = rig();
        state.contexts = contexts;
        state.canBranch = canBranch;
        const listing = keys.resolve();
        expect(listing.every((c) => contexts.includes(c.context))).toBe(true);
        for (const view of listing) {
          for (const binding of view.keys) {
            const shift = binding.startsWith('Shift+');
            const key = shift ? binding.slice(6) : binding;
            state.ran.length = 0;
            state.playing = false;
            const result = keys.press({ key: key === 'Space' ? ' ' : key, shift });
            expect(result.handled).toBe(true);
            if (!view.available) {
              // Shown as unavailable ⇒ pressing it runs nothing, and gives the same reason.
              if (!listing.some((o) => o.available && o.keys.includes(binding))) {
                expect(state.ran).toEqual([]);
                expect(result).toMatchObject({ ran: false, reason: view.reason });
              }
            } else if (view.shadowed) {
              expect(state.ran).not.toContain(view.id);
            } else if (!listing.some((o) => o !== view && o.available && o.keys.includes(binding) && listing.indexOf(o) < listing.indexOf(view))) {
              expect(state.ran).toEqual([view.id]);
            }
          }
        }
        // And a key nothing lists does nothing.
        expect(keys.press({ key: 'z' })).toEqual({ handled: false });
      }
    }
  });

  it('commands of inactive contexts do not exist: not listed, not dispatched, not invocable', () => {
    const { keys, state } = rig();
    state.contexts = ['play'];
    expect(keys.resolve().map((c) => c.id)).toEqual(['mark', 'help']);
    expect(keys.press({ key: ' ' })).toEqual({ handled: false });
    expect(keys.invoke('session.play')).toEqual({ handled: false });
    expect(state.ran).toEqual([]);
  });

  it('a shared key goes to the first available command, and the other is marked shadowed', () => {
    const { keys, state } = rig();
    state.contexts = ['play', 'session', 'ghost'];
    const listing = keys.resolve();
    expect(listing.find((c) => c.id === 'ghost.play')).toMatchObject({ available: true, shadowed: false });
    expect(listing.find((c) => c.id === 'session.play')).toMatchObject({ shadowed: true });
    keys.press({ key: ' ' });
    expect(state.ran).toEqual(['ghost.play']);
  });

  it('an unavailable command says why, to the listing and to the key alike, and does not run', () => {
    const { keys, state } = rig();
    expect(keys.resolve().find((c) => c.id === 'session.branch')).toMatchObject({ available: false, reason: 'nothing to branch from' });
    expect(keys.press({ key: 'b' })).toEqual({ handled: true, ran: false, id: 'session.branch', reason: 'nothing to branch from' });
    expect(keys.invoke('session.branch')).toMatchObject({ ran: false });
    expect(state.ran).toEqual([]);
    state.canBranch = true;
    expect(keys.press({ key: 'b' })).toMatchObject({ ran: true });
  });

  it('labels follow state', () => {
    const { keys, state } = rig();
    state.contexts = ['ghost'];
    expect(keys.resolve()[0]!.label).toBe('play');
    keys.press({ key: ' ' });
    expect(keys.resolve()[0]!.label).toBe('pause');
  });

  it('a held key repeats only commands that ask for it', () => {
    const { keys, state } = rig();
    keys.press({ key: 'ArrowLeft' });
    keys.press({ key: 'ArrowLeft', repeat: true });
    keys.press({ key: 'm' });
    expect(keys.press({ key: 'm', repeat: true })).toMatchObject({ handled: true, ran: false });
    expect(state.ran).toEqual(['session.back', 'session.back', 'mark']);
  });

  it('Shift selects a different command, and the continuations of Shift can be listed', () => {
    const { keys, state } = rig();
    keys.press({ key: 'ArrowLeft', shift: true });
    expect(state.ran).toEqual(['session.start']);
    // Both continuations of Shift: the explicit one, and `?`, which a US keyboard produces with Shift (see below).
    expect(keys.shifted()).toEqual(['Shift+ArrowLeft', '?']);
  });

  it('marks what was just invoked, briefly', () => {
    const { keys, state } = rig();
    keys.press({ key: 'm' });
    expect(keys.resolve().find((c) => c.id === 'mark')!.recent).toBe(true);
    state.now += 1000;
    expect(keys.resolve().find((c) => c.id === 'mark')!.recent).toBe(false);
  });

  it('refuses two commands with one id', () => {
    const { keys } = rig();
    expect(() => keys.register([{ id: 'mark', label: 'x', keys: [], context: 'play', group: 'g', run: () => undefined }])).toThrow(/twice/);
  });
});

/**
 * The 0.3 discrepancy: holding Shift advertised `Shift+ArrowLeft` but not `?`
 * or `+`, because punctuation is bound as the character produced and the
 * overlay looked for a `Shift+` prefix. Keys, characters and Shift are now
 * one model (keylight.ts), read by dispatch, the overlay and evaluators.
 */
describe('keylight: characters that are reached with Shift', () => {
  function zoomRig(): { keys: Keylight; ran: string[] } {
    const ran: string[] = [];
    const keys = new Keylight(() => ['session']);
    const cmd = (id: string, bindings: string[]): Command => ({ id, label: id, keys: bindings, context: 'session', group: 'g', run: () => ran.push(id) });
    keys.register([cmd('zoom.in', ['=', '+']), cmd('zoom.out', ['-']), cmd('help', ['?']), cmd('mark.previous', ['[']), cmd('start', ['Shift+ArrowLeft']), cmd('mark', ['m'])]);
    return { keys, ran };
  }
  const withShift = (keys: Keylight): Record<string, string[]> => Object.fromEntries(keys.resolve().map((c) => [c.id, c.withShift.map((w) => `${w.binding}:${w.basis}`)]));

  it('tells named keys, letters and characters apart', () => {
    expect(bindingKind('Shift+ArrowLeft')).toBe('named');
    expect(bindingKind('Space')).toBe('named');
    expect(bindingKind('m')).toBe('letter');
    expect(bindingKind('ä')).toBe('letter');
    expect(bindingKind('?')).toBe('character');
    expect(bindingKind('=')).toBe('character');
    expect(bindingKind('1')).toBe('character');
  });

  it('with nothing known about the keyboard, lights ? and + as a US layout would — and says it is assuming', () => {
    const { keys } = zoomRig();
    expect(withShift(keys)).toEqual({ 'zoom.in': ['+:assumed'], 'zoom.out': [], help: ['?:assumed'], 'mark.previous': [], start: ['Shift+ArrowLeft:explicit'], mark: [] });
    expect(keys.shifted()).toEqual(['+', '?', 'Shift+ArrowLeft']);
  });

  it('= and + are one command by two routes: plain and shifted presses of the same physical key both run it', () => {
    const { keys, ran } = zoomRig();
    expect(keys.press({ key: '=', code: 'Equal' })).toMatchObject({ ran: true, id: 'zoom.in' });
    expect(keys.press({ key: '+', code: 'Equal', shift: true })).toMatchObject({ ran: true, id: 'zoom.in' });
    expect(keys.press({ key: '?', code: 'Slash', shift: true })).toMatchObject({ ran: true, id: 'help' });
    expect(ran).toEqual(['zoom.in', 'zoom.in', 'help']);
    // Having seen them, the registry no longer assumes.
    expect(withShift(keys)['zoom.in']).toEqual(['+:observed']);
    expect(withShift(keys).help).toEqual(['?:observed']);
  });

  it('believes the keyboard over the assumption: a layout where + is unshifted and [ needs a modifier', () => {
    const { keys, ran } = zoomRig();
    // e.g. a German keyboard: + has its own key; ? is Shift+ß; [ is AltGr+8 (arrives unshifted).
    keys.press({ key: '+', code: 'BracketRight' });
    keys.press({ key: '?', code: 'Minus', shift: true });
    keys.press({ key: '[', code: 'Digit8' });
    expect(ran).toEqual(['zoom.in', 'help', 'mark.previous']);
    const lit = withShift(keys);
    expect(lit['zoom.in']).toEqual([]);
    expect(lit.help).toEqual(['?:observed']);
    expect(lit['mark.previous']).toEqual([]);
  });

  it('uses the unshifted layer where the browser reports one, and labels the answer as layout knowledge', () => {
    const layout = new KeyLayout();
    layout.setBaseLayer(['a', 'm', '+', '-', '#', 'ß', ',', '.']);
    expect(layout.needsShift('+')).toEqual({ shift: false, basis: 'layout' });
    expect(layout.needsShift('?')).toEqual({ shift: true, basis: 'layout' });
    expect(layout.withShift('m')).toBeNull();
    expect(layout.withShift('Shift+g')).toEqual({ binding: 'Shift+g', basis: 'explicit' });
  });

  it('does not learn the layout from the numeric keypad, which gives + without Shift everywhere', () => {
    const { keys, ran } = zoomRig();
    expect(keys.press({ key: '+', code: 'NumpadAdd' })).toMatchObject({ ran: true });
    expect(ran).toEqual(['zoom.in']);
    expect(withShift(keys)['zoom.in']).toEqual(['+:assumed']);
  });

  it('a letter with Shift held is a different stroke, and is not advertised as a continuation of Shift', () => {
    const { keys, ran } = zoomRig();
    expect(strokeName({ key: 'M', shift: true })).toBe('Shift+m');
    expect(keys.press({ key: 'M', shift: true })).toEqual({ handled: false });
    expect(ran).toEqual([]);
    expect(withShift(keys).mark).toEqual([]);
  });

  it('what is advertised with Shift held is exactly what a shifted press reaches (the agreement, for Shift)', () => {
    const { keys, ran } = zoomRig();
    for (const view of keys.resolve()) {
      for (const { binding } of view.withShift) {
        ran.length = 0;
        const key = binding.startsWith('Shift+') ? binding.slice(6) : binding;
        expect(keys.press({ key, shift: true })).toMatchObject({ handled: true, ran: true, id: view.id });
        expect(ran).toEqual([view.id]);
      }
    }
    expect(keys.bindsCharacter('[')).toBe(true);
    expect(keys.bindsCharacter('m')).toBe(false);
    expect(keys.bindsCharacter('{')).toBe(false);
  });
});
