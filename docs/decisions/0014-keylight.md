# 0014 — Keylight: one registry for what the keyboard can do

_2026-12-19._

**Problem.** The Ghost comparison adds some twenty keyboard actions to a page
whose first-contact experience is deliberately wordless. Keys were handled by
one `keydown` function with inline conditions; what a key would do at a given
moment was knowable only by reading it.

**Decision.** A small registry (`src/keys/keylight.ts`) of commands:

```ts
{ id, label | () => label, keys, context, group,
  when?: () => {ok: true} | {ok: false, reason},
  preview?: () => string | null, run, repeat? }
```

`Keylight.resolve()` returns every *present* command with its current label,
availability, reason and preview. **Dispatch, the overlay and the evaluator
all read that one answer**: `press()` runs what `resolve()` says is
available; the overlay (`keys/overlay.ts`) draws what it returns and knows
nothing else; `handshake.commands()` returns it. Every button in the Ghost
bar invokes a command by id, so a button and its key cannot disagree either.
The old `keydown` handler is gone; handlers call the existing controller and
observatory methods.

## Choices

- **Contexts, not predicates alone.** A command belongs to `play`, `session`
  or `ghost`. Commands of inactive contexts do not exist — not dispatched,
  not listed. Within an active context a command can be unavailable and then
  says why ("no later stretch differs"). Two present commands may share a
  key; the first available one has it and the other is reported `shadowed`.
- **Stable semantic ids** (`ghost.jump.first`, `session.branch`), independent
  of keys and labels.
- **Shift is the only modifier.** ⌘, Ctrl and Alt combinations are returned
  to the browser and the system untouched; this is what makes it safe on
  macOS, where most of them are taken. Letters and named keys carry Shift
  explicitly (`Shift+ArrowLeft`); punctuation is matched as the character
  produced (`?`, `[`), whatever the layout needed to produce it.
- **Fields and buttons keep their keys.** Nothing is dispatched while typing
  in an input, select, textarea or editable element. Space and Enter on a
  focused button belong to the button; and a button clicked with a pointer
  gives up focus afterwards, so that Space then means what the overlay says.
  (Found by test: after the opening "touch", Space did nothing, because the
  faded button still had focus.)
- **Repeat is per command.** Nudges and steps repeat while held; marking,
  toggles and jumps run once.
- **Modifier state is forgotten** on key-up, on window blur and when the tab
  is hidden — a release that happens elsewhere is never delivered.
- **Hidden by default.** `?` pins the strip; holding Shift for a third of a
  second reveals it while held, with Shift's continuations lit, but only once
  the Observatory is open; a *keys* button sits in the Observatory header.
  A participant who never opens the Observatory never sees it.
- **Touch.** Every cap is a button that invokes the same command.
- **Feedback.** The command just run flashes; a key that is listed but
  unavailable shows its reason for a moment.

## Hidden conditions

In a blind session only the `play` context exists (mark, observatory, keys,
close), and no label, availability or reason in it reads the counterpart. The
Observatory's commands, the Ghost comparison's included, do not exist until
the session ends — under every condition alike. A browser check opens eight
blind sessions covering three or more hidden conditions and requires the
command list, the overlay's markup and the sealed panel to be identical.

## Not built, on purpose

Chords and sequences, user rebinding, nested menus, a command palette,
per-command icons, persistence of the pinned state. The first consumer that
needs one of these can add it; the registry is a hundred lines of logic.

## Consequences

- A new keyboard action is one entry in `app/commands.ts`, and appears in the
  overlay, the evaluator and the tests' agreement check with no further work.
- `tests/keylight.test.ts` checks, for every context combination, that each
  listed binding does exactly what its listing says; the browser check does
  the same against real key events and real state.

## Revision, 0.4.0 — keys, characters and Shift

**Problem found in use.** Holding Shift lit `Shift+←` but not `?` or `+`.
Letters and named keys are bound with Shift stated (`Shift+ArrowLeft`);
punctuation is bound as the character produced (`?`, `+`), so that the binding
works on any layout that can produce it. The overlay recognised a continuation
of Shift by the `Shift+` prefix, so characters that happen to need Shift were
never advertised.

**Decision.** Keep both kinds of binding and say what each means
(`bindingKind`: *named*, *letter*, *character*). Add `KeyLayout`, which
answers one question — does this character take Shift on this keyboard? — and
states its evidence:

- `observed`: the character has been seen arriving with, or without, Shift;
- `layout`: the browser reported the unshifted layer
  (`navigator.keyboard.getLayoutMap()`, Chromium only) and the character is
  not on it;
- `assumed`: neither; a US layout is assumed.

`CommandView.withShift` carries the answer. Dispatch, the overlay and
`handshake.commands()` read that one field, so they cannot disagree. Within a
lit chip only the caps Shift leads to are lit (for `= +`, the `+`), and the
tooltip states the basis.

**Also corrected at the event boundary** (`main.ts`): IME composition and
dead keys are not commands; AltGr / Option is accepted when it is how the
layout produces a bound character (`[` on a German keyboard) and refused
otherwise; a Shift whose key-up was never delivered is resynchronised from the
next event's `shiftKey`.

**The approximation, stated.** The web platform does not expose the shifted
layer of a layout. Until a character has been pressed once, or on a browser
without the layout map, the overlay shows what a US keyboard would need and
labels it `assumed`. On a layout where `?` is unshifted, Shift will light `?`
until `?` is first pressed; pressing it always works, because dispatch never
depended on the answer. `layout` evidence treats "not on the unshifted layer"
as "needs Shift", which is wrong for characters reached only through AltGr.
The numeric keypad is ignored as evidence.

**Not done.** No rebinding, chords or per-layout tables: this is a correction
to one model, not a shortcut framework.
