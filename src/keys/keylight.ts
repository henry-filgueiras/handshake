/**
 * Keylight: a small registry of keyboard commands that can answer, at any
 * moment, "what can I meaningfully do from here?"
 *
 * One model serves three readers:
 *   - dispatch (`press`): a key does what the registry says it does now;
 *   - the overlay (keys/overlay.ts): shows what the registry says;
 *   - evaluators (`handshake.commands()`): read what the registry says.
 * All three go through `resolve()`, so they cannot disagree.
 *
 * A command belongs to a context ("play", "session", "ghost"). Only commands
 * of the active contexts exist at all: they are not dispatched and not shown
 * otherwise. Within an active context a command may still be unavailable,
 * and then says why. When two present commands share a key, the first that
 * is available has it.
 *
 * Deliberately not a framework: no chords, no user rebinding, no nesting.
 * Shift is the only modifier, because ⌘/Ctrl/Alt combinations belong to the
 * browser and the system.
 *
 * KEYS, CHARACTERS AND SHIFT. Five things are kept apart:
 *
 *   physical key     which key was pressed (`KeyboardEvent.code`: "Slash")
 *   character        what it produced (`KeyboardEvent.key`: "?")
 *   modifiers        what was held (Shift; AltGraph / Option when they are
 *                    what the layout needs to produce the character)
 *   binding          what a command asks for: a named key or a letter, with
 *                    Shift stated (`Shift+ArrowLeft`, `m`); or a character
 *                    (`?`, `[`, `+`), meaning "whatever produces this
 *                    character on this keyboard"
 *   candidates       what to light while Shift is held
 *
 * Dispatch needs only the binding: a character binding matches the character
 * produced, so it works on any layout that can produce it. The candidates
 * need more: whether `?` is reached with Shift depends on the keyboard (it is
 * Shift+/ on a US layout, Shift+ß on a German one, unshifted on some). So a
 * `KeyLayout` answers "does this character need Shift here?" from the best
 * evidence it has, and says which evidence that was:
 *
 *   observed   this character was seen arriving with (or without) Shift
 *   layout     the browser reported the unshifted layer and it is not on it
 *   assumed    neither: the US layout is assumed, and the answer may be wrong
 *
 * `resolve()` reports both, so the overlay and an evaluator read the same
 * answer and can tell a fact from an assumption.
 */

export type Availability = { ok: true } | { ok: false; reason: string };
const OK: Availability = { ok: true };

export interface Command {
  /** Stable and semantic: `ghost.jump.first-divergence`, not `key-d`. */
  id: string;
  /** What it will do now. A function when that depends on state ("play" / "pause"). */
  label: string | (() => string);
  /** Bindings, e.g. `Space`, `ArrowLeft`, `Shift+ArrowLeft`, `m`, `?`. The first is the one shown. */
  keys: readonly string[];
  context: string;
  /** Loose grouping for display. */
  group: string;
  when?: () => Availability;
  /** Optional: what invoking it would lead to ("0:42 · first different note"). */
  preview?: () => string | null;
  run: () => void;
  /** Whether holding the key repeats it. Default: no. */
  repeat?: boolean;
}

export interface CommandView {
  id: string;
  label: string;
  keys: string[];
  context: string;
  group: string;
  available: boolean;
  /** Why not, when unavailable. */
  reason: string | null;
  preview: string | null;
  /** True if one of its keys is at present taken by an earlier available command (it cannot be reached by that key). */
  shadowed: boolean;
  repeat: boolean;
  /** Invoked within the last moment (for the overlay's flash). */
  recent: boolean;
  /**
   * Those of its bindings that can be pressed while Shift is held — explicit
   * `Shift+` bindings, and characters this keyboard produces with Shift —
   * each with the evidence for it. Empty if Shift leads nowhere for it.
   */
  withShift: { binding: string; basis: ShiftBasis }[];
}

export interface KeyStroke {
  /** The character or key name produced (`KeyboardEvent.key`). */
  key: string;
  shift?: boolean;
  repeat?: boolean;
  /** The physical key (`KeyboardEvent.code`), where known. Used only to learn the layout, never to dispatch. */
  code?: string;
}

export type ShiftBasis = 'explicit' | 'observed' | 'layout' | 'assumed';
export type BindingKind = 'named' | 'letter' | 'character';

/** What a binding string asks for. Named keys and letters state Shift; a character is whatever produces it. */
export function bindingKind(binding: string): BindingKind {
  const base = binding.startsWith('Shift+') ? binding.slice(6) : binding;
  if (base.length !== 1) return 'named';
  return /\p{L}/u.test(base) ? 'letter' : 'character';
}

/** The characters that need Shift on a US keyboard. An assumption about layout: used only when nothing better is known. */
const US_SHIFTED = new Set('~!@#$%^&*()_+{}|:"<>?');

/**
 * What is known about this keyboard's layout, as far as it bears on Shift.
 * Nothing here can be complete — the web platform does not expose the shifted
 * layer of a layout — so every answer carries its basis.
 */
export class KeyLayout {
  private readonly seenShifted = new Set<string>();
  private readonly seenPlain = new Set<string>();
  private base: Set<string> | null = null;

  /** A key event produced a character: remember how. The numeric keypad is left out (it produces `+` and `-` unshifted on every layout). */
  observe(stroke: KeyStroke): void {
    if (stroke.key.length !== 1 || bindingKind(stroke.key) !== 'character' || stroke.code?.startsWith('Numpad')) return;
    (stroke.shift ? this.seenShifted : this.seenPlain).add(stroke.key);
  }

  /** The characters on the unshifted layer, where the browser can say (Chromium's `navigator.keyboard.getLayoutMap()`). */
  setBaseLayer(characters: Iterable<string>): void {
    this.base = new Set(characters);
  }

  /** Does producing `character` take Shift on this keyboard, and how is that known? */
  needsShift(character: string): { shift: boolean; basis: ShiftBasis } {
    if (this.seenShifted.has(character)) return { shift: true, basis: 'observed' };
    if (this.seenPlain.has(character)) return { shift: false, basis: 'observed' };
    // Not on the unshifted layer: it takes a modifier. Usually Shift; on some layouts AltGr — an approximation, and labelled as one step short of observed.
    if (this.base && this.base.size > 0) return { shift: !this.base.has(character), basis: 'layout' };
    return { shift: US_SHIFTED.has(character), basis: 'assumed' };
  }

  /** Can `binding` be pressed while Shift is held? */
  withShift(binding: string): { binding: string; basis: ShiftBasis } | null {
    if (binding.startsWith('Shift+')) return { binding, basis: 'explicit' };
    if (bindingKind(binding) !== 'character') return null;
    const { shift, basis } = this.needsShift(binding);
    return shift ? { binding, basis } : null;
  }
}

export type PressResult =
  | { handled: false }
  | { handled: true; ran: true; id: string }
  | { handled: true; ran: false; id: string; reason: string };

const NAMED: Record<string, string> = { ' ': 'Space', Spacebar: 'Space', Esc: 'Escape', Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown' };
const RECENT_MS = 450;

/**
 * A key event as a binding string. Letters and named keys carry Shift
 * explicitly (`Shift+ArrowLeft`, `Shift+g`); punctuation and digits are taken
 * as the character produced, whatever the layout needed to produce it (`?`).
 */
export function strokeName(stroke: KeyStroke): string {
  const raw = NAMED[stroke.key] ?? stroke.key;
  if (raw.length === 1) {
    if (bindingKind(raw) === 'letter') return (stroke.shift ? 'Shift+' : '') + raw.toLowerCase();
    return raw;
  }
  return (stroke.shift ? 'Shift+' : '') + raw;
}

const GLYPHS: Record<string, string> = { Space: 'space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'esc', Enter: '↵' };
/** A binding as it is printed on a key cap. */
export function keyCap(binding: string): string {
  const shift = binding.startsWith('Shift+');
  const base = shift ? binding.slice(6) : binding;
  const cap = GLYPHS[base] ?? (base.length === 1 ? base.toUpperCase() : base);
  return (shift ? '⇧' : '') + cap;
}

export class Keylight {
  private commands: Command[] = [];
  private last: { id: string; at: number } | null = null;
  /** Called after anything is invoked (the overlay redraws). */
  onInvoke: ((id: string, ok: boolean) => void) | null = null;
  /** What is known of the keyboard's layout. One instance serves dispatch, the overlay and evaluators. */
  readonly layout = new KeyLayout();

  constructor(
    /** The contexts whose commands exist right now, in no particular order. */
    private readonly contexts: () => readonly string[],
    private readonly clock: () => number = () => Date.now(),
  ) {}

  register(commands: readonly Command[]): void {
    for (const c of commands) {
      if (this.commands.some((x) => x.id === c.id)) throw new Error(`command "${c.id}" registered twice`);
      this.commands.push(c);
    }
  }

  /** Every present command with its current availability: the single answer everything else reads. */
  resolve(): CommandView[] {
    const active = new Set(this.contexts());
    const taken = new Set<string>();
    const now = this.clock();
    const out: CommandView[] = [];
    for (const c of this.commands) {
      if (!active.has(c.context)) continue;
      const a = c.when ? c.when() : OK;
      const shadowed = a.ok && c.keys.length > 0 && c.keys.every((k) => taken.has(k));
      if (a.ok) for (const k of c.keys) taken.add(k);
      out.push({
        id: c.id,
        label: typeof c.label === 'function' ? c.label() : c.label,
        keys: [...c.keys],
        context: c.context,
        group: c.group,
        available: a.ok,
        reason: a.ok ? null : a.reason,
        preview: a.ok && c.preview ? c.preview() : null,
        shadowed,
        repeat: c.repeat === true,
        recent: this.last !== null && this.last.id === c.id && now - this.last.at < RECENT_MS,
        withShift: c.keys.flatMap((k) => this.layout.withShift(k) ?? []),
      });
    }
    return out;
  }

  /** Which present command a key means now: the first available one bound to it, else the first bound to it. */
  commandFor(binding: string): { command: Command; availability: Availability } | null {
    const active = new Set(this.contexts());
    let fallback: { command: Command; availability: Availability } | null = null;
    for (const c of this.commands) {
      if (!active.has(c.context) || !c.keys.includes(binding)) continue;
      const availability = c.when ? c.when() : OK;
      if (availability.ok) return { command: c, availability };
      fallback ??= { command: c, availability };
    }
    return fallback;
  }

  /** A key was pressed. `handled` means the key belongs to a present command (whether or not it could run). */
  press(stroke: KeyStroke): PressResult {
    this.layout.observe(stroke);
    const found = this.commandFor(strokeName(stroke));
    if (!found) return { handled: false };
    const { command, availability } = found;
    if (!availability.ok) {
      this.onInvoke?.(command.id, false);
      return { handled: true, ran: false, id: command.id, reason: availability.reason };
    }
    // A held key repeats only the commands that ask for it; the others have already run once.
    if (stroke.repeat && !command.repeat) return { handled: true, ran: false, id: command.id, reason: 'held key: this command does not repeat' };
    return this.execute(command);
  }

  /** Invoke by id (a click on the overlay, or a test). Same availability rule as a key. */
  invoke(id: string): PressResult {
    const active = new Set(this.contexts());
    const command = this.commands.find((c) => c.id === id && active.has(c.context));
    if (!command) return { handled: false };
    const availability = command.when ? command.when() : OK;
    if (!availability.ok) {
      this.onInvoke?.(id, false);
      return { handled: true, ran: false, id, reason: availability.reason };
    }
    return this.execute(command);
  }

  private execute(command: Command): PressResult {
    command.run();
    this.last = { id: command.id, at: this.clock() };
    this.onInvoke?.(command.id, true);
    return { handled: true, ran: true, id: command.id };
  }

  /**
   * Bindings that continue from a held Shift, among present commands:
   * explicit `Shift+` bindings and the characters this keyboard produces
   * with Shift. The same answer the overlay lights and `resolve()` reports.
   */
  shifted(): string[] {
    return this.resolve().flatMap((c) => c.withShift.map((w) => w.binding));
  }

  /** Is there a present command bound to this character as a character (not a letter or a named key)? */
  bindsCharacter(character: string): boolean {
    return character.length === 1 && bindingKind(character) === 'character' && this.commandFor(character) !== null;
  }
}
