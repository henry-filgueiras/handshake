/**
 * The keyboard commands of the page, as Keylight commands (keys/keylight.ts).
 *
 * Contexts:
 *   play      a session exists (always, once begun)
 *   session   the Observatory is showing the session view
 *   ghost     the Observatory is showing the Ghost comparison
 *
 * In a blind session only `play` exists, and nothing in it depends on which
 * counterpart is present: the listing is the same under every condition.
 *
 * Bindings avoid ⌘ / Ctrl / Alt entirely (those belong to the browser and
 * the system) and use Shift as the only modifier.
 */
import type { SessionController } from './controller';
import type { Observatory } from '../observatory/observatory';
import { TICK_HZ } from '../core/time';
import type { Availability, Command } from '../keys/keylight';
import { clock } from '../observatory/inspector';

export interface CommandHost {
  controller: SessionController;
  observatory: Observatory;
  placeMark(): void;
  toggleKeys(): void;
  keysPinned(): boolean;
  /** The visual treatment in use, and the switch between them. */
  treatment(): string;
  toggleTreatment(): void;
  /** Close whatever is open in front (menu, then Observatory). Returns false if nothing was. */
  dismiss(): boolean;
  somethingToDismiss(): boolean;
}

const OK: Availability = { ok: true };
const no = (reason: string): Availability => ({ ok: false, reason });

export function activeContexts(host: CommandHost): string[] {
  const { controller, observatory } = host;
  if (controller.mode === 'idle') return [];
  const contexts = ['play'];
  if (controller.blind || !observatory.open) return contexts;
  if (observatory.ghost.active) contexts.push('ghost');
  else if (observatory.sessionShown) contexts.push('session');
  return contexts;
}

export function contextTitle(host: CommandHost): string {
  const contexts = activeContexts(host);
  return contexts.includes('ghost') ? 'Ghost twin' : contexts.includes('session') ? 'Observatory' : 'Playing';
}

export function buildCommands(host: CommandHost): Command[] {
  const { controller: c, observatory: obs } = host;
  const ghost = obs.ghost;
  const ready = (): Availability => ghost.ready();
  const and = (...checks: (() => Availability)[]) => (): Availability => {
    for (const check of checks) {
      const a = check();
      if (!a.ok) return a;
    }
    return OK;
  };
  const sessionMarks = (): number[] => c.annotations.marks.map((m) => m.tick).sort((a, b) => a - b);
  const sessionMark = (direction: 1 | -1): number | null => {
    const at = c.sim.tick;
    const ticks = sessionMarks();
    if (direction > 0) return ticks.find((t) => t > at) ?? null;
    let found: number | null = null;
    for (const t of ticks) if (t < at) found = t;
    return found;
  };
  const reviewEnd = (): number | null => (c.source ? c.source.endTick : null);
  const twinLabel = (i: number): string => ghost.result?.set.runs[i]?.variant.label ?? `twin ${i + 1}`;
  const preview = (tick: number | null | undefined): string | null => (tick === null || tick === undefined ? null : clock(Math.round(tick)));

  const hear = (i: number): Command => ({
    id: `ghost.hear.${i + 1}`,
    label: () => `hear ${twinLabel(i)}`,
    keys: [String(i + 1)],
    context: 'ghost',
    group: 'listen',
    when: and(ready, () => (ghost.result && i < ghost.result.set.runs.length ? OK : no(`only ${ghost.result?.set.runs.length ?? 0} twins are loaded`))),
    run: () => void ghost.hear(i),
  });

  return [
    // --------------------------------------------------------------- ghost ---
    // Listed before the session's commands: where both are present, the Ghost comparison has the keys.
    { id: 'ghost.play', label: () => (ghost.playing ? 'pause' : 'play'), keys: ['Space'], context: 'ghost', group: 'transport', when: ready, run: () => ghost.toggle() },
    { id: 'ghost.back', label: '−1 s', keys: ['ArrowLeft'], context: 'ghost', group: 'transport', when: ready, run: () => ghost.nudge(-1), repeat: true },
    { id: 'ghost.forward', label: '+1 s', keys: ['ArrowRight'], context: 'ghost', group: 'transport', when: ready, run: () => ghost.nudge(1), repeat: true },
    { id: 'ghost.back.far', label: '−5 s', keys: ['Shift+ArrowLeft'], context: 'ghost', group: 'transport', when: ready, run: () => ghost.nudge(-5), repeat: true },
    { id: 'ghost.forward.far', label: '+5 s', keys: ['Shift+ArrowRight'], context: 'ghost', group: 'transport', when: ready, run: () => ghost.nudge(5), repeat: true },
    hear(0),
    hear(1),
    hear(2),
    hear(3),
    {
      id: 'ghost.flip',
      label: () => `switch to ${twinLabel(ghost.mode === 'solo' && ghost.heard === 0 ? ghost.alt : ghost.mode === 'solo' ? 0 : ghost.heard === 0 ? ghost.alt : 0)}`,
      keys: ['x'],
      context: 'ghost',
      group: 'listen',
      when: ready,
      run: () => ghost.flip(),
    },
    { id: 'ghost.human', label: () => (ghost.humanMuted ? 'unmute the participant' : 'mute the participant'), keys: ['h'], context: 'ghost', group: 'listen', when: ready, run: () => ghost.toggleHuman() },
    { id: 'ghost.mode.split', label: () => (ghost.mode === 'split' ? 'back to one at a time' : 'left | right'), keys: ['s'], context: 'ghost', group: 'listen', when: ready, run: () => ghost.setMode('split') },
    { id: 'ghost.mode.difference', label: () => (ghost.mode === 'difference' ? 'back to one at a time' : 'differences only'), keys: ['u'], context: 'ghost', group: 'listen', when: ready, run: () => ghost.setMode('difference') },
    {
      id: 'ghost.jump.first',
      label: () => (ghost.firstDivergence()?.kind === 'audible' || !ghost.firstDivergence() ? 'where they part' : 'first difference'),
      keys: ['d'],
      context: 'ghost',
      group: 'find',
      when: and(ready, () => (ghost.firstDivergence() ? OK : no('these two never differ'))),
      preview: () => preview(ghost.firstDivergence()?.tick),
      run: () => ghost.jumpFirst(),
    },
    {
      id: 'ghost.jump.previous',
      label: 'previous difference',
      keys: [','],
      context: 'ghost',
      group: 'find',
      when: and(ready, () => (ghost.neighbour(ghost.divergences(), -1) !== null ? OK : no(ghost.divergences().length ? 'no earlier stretch differs' : 'no stretch differs'))),
      preview: () => preview(ghost.neighbour(ghost.divergences(), -1)),
      run: () => ghost.jumpDivergence(-1),
      repeat: true,
    },
    {
      id: 'ghost.jump.next',
      label: 'next difference',
      keys: ['.'],
      context: 'ghost',
      group: 'find',
      when: and(ready, () => (ghost.neighbour(ghost.divergences(), 1) !== null ? OK : no(ghost.divergences().length ? 'no later stretch differs' : 'no stretch differs'))),
      preview: () => preview(ghost.neighbour(ghost.divergences(), 1)),
      run: () => ghost.jumpDivergence(1),
      repeat: true,
    },
    {
      id: 'ghost.mark.previous',
      label: 'previous mark',
      keys: ['['],
      context: 'ghost',
      group: 'find',
      when: and(ready, () => (ghost.neighbour(ghost.markTicks(), -1) !== null ? OK : no(ghost.markTicks().length ? 'no earlier mark' : 'no marks on this session'))),
      preview: () => preview(ghost.neighbour(ghost.markTicks(), -1)),
      run: () => ghost.jumpMark(-1),
    },
    {
      id: 'ghost.mark.next',
      label: 'next mark',
      keys: [']'],
      context: 'ghost',
      group: 'find',
      when: and(ready, () => (ghost.neighbour(ghost.markTicks(), 1) !== null ? OK : no(ghost.markTicks().length ? 'no later mark' : 'no marks on this session'))),
      preview: () => preview(ghost.neighbour(ghost.markTicks(), 1)),
      run: () => ghost.jumpMark(1),
    },
    { id: 'ghost.loop', label: () => (ghost.looping ? 'stop looping' : 'loop here'), keys: ['l'], context: 'ghost', group: 'find', when: ready, run: () => ghost.toggleLoop() },
    {
      id: 'ghost.inspect',
      label: 'why: this decision',
      keys: ['Enter'],
      context: 'ghost',
      group: 'find',
      when: and(ready, () => (ghost.reference && ghost.reference.decisions.length > 0 ? OK : no('no decisions were made'))),
      run: () => void ghost.inspectAtCursor(),
    },
    { id: 'ghost.close', label: 'back to the session', keys: ['g'], context: 'ghost', group: 'view', run: () => obs.setView('session') },

    // ------------------------------------------------------------- session ---
    {
      id: 'session.play',
      label: () => (c.mode === 'paused' ? 'play' : 'pause'),
      keys: ['Space'],
      context: 'session',
      group: 'transport',
      when: () => (obs.canPlay() ? OK : no('at the end of the session')),
      run: () => obs.act('play'),
    },
    {
      id: 'session.back',
      label: '−1 s',
      keys: ['ArrowLeft'],
      context: 'session',
      group: 'transport',
      when: () => (c.sim.tick > 0 ? OK : no('at the beginning')),
      run: () => c.seek(Math.max(0, c.sim.tick - TICK_HZ)),
      repeat: true,
    },
    {
      id: 'session.forward',
      label: '+1 s',
      keys: ['ArrowRight'],
      context: 'session',
      group: 'transport',
      when: () => (reviewEnd() !== null && c.sim.tick >= (reviewEnd() as number) ? no('at the end of the recording') : c.ended && !c.source ? no('the session has ended') : OK),
      run: () => obs.act('step100'),
      repeat: true,
    },
    { id: 'session.step.back', label: '−1 tick', keys: [','], context: 'session', group: 'transport', when: () => (c.sim.tick > 0 ? OK : no('at the beginning')), run: () => c.seek(c.sim.tick - 1), repeat: true },
    {
      id: 'session.step',
      label: '+1 tick',
      keys: ['.'],
      context: 'session',
      group: 'transport',
      when: () => (reviewEnd() !== null && c.sim.tick >= (reviewEnd() as number) ? no('at the end of the recording') : c.ended && !c.source ? no('the session has ended') : OK),
      run: () => obs.act('step1'),
      repeat: true,
    },
    { id: 'session.start', label: 'to the beginning', keys: ['Shift+ArrowLeft'], context: 'session', group: 'transport', when: () => (c.sim.tick > 0 ? OK : no('at the beginning')), run: () => obs.act('start') },
    {
      id: 'session.mark.previous',
      label: 'previous mark',
      keys: ['['],
      context: 'session',
      group: 'find',
      when: () => (sessionMark(-1) !== null ? OK : no(sessionMarks().length ? 'no earlier mark' : 'no marks yet')),
      preview: () => preview(sessionMark(-1)),
      run: () => c.seek(sessionMark(-1) as number),
    },
    {
      id: 'session.mark.next',
      label: 'next mark',
      keys: [']'],
      context: 'session',
      group: 'find',
      when: () => (sessionMark(1) !== null ? OK : no(sessionMarks().length ? 'no later mark' : 'no marks yet')),
      preview: () => preview(sessionMark(1)),
      run: () => c.seek(sessionMark(1) as number),
    },
    {
      id: 'session.branch',
      label: 'branch from here',
      keys: ['b'],
      context: 'session',
      group: 'find',
      when: () => (c.source ? OK : no('only while reviewing a recording or an ended session')),
      run: () => obs.act('branch'),
    },
    { id: 'session.follow', label: () => (obs.following ? 'stop following' : 'follow the cursor'), keys: ['f'], context: 'session', group: 'view', run: () => obs.act('follow') },
    { id: 'session.zoom.in', label: 'zoom in', keys: ['=', '+'], context: 'session', group: 'view', run: () => obs.act('zoomin'), repeat: true },
    { id: 'session.zoom.out', label: 'zoom out', keys: ['-'], context: 'session', group: 'view', run: () => obs.act('zoomout'), repeat: true },
    {
      id: 'ghost.open',
      label: 'Ghost twin',
      keys: ['g'],
      context: 'session',
      group: 'view',
      when: () => obs.canGhost(),
      run: () => obs.setView('ghost'),
    },

    // ---------------------------------------------------------------- play ---
    { id: 'mark', label: 'mark this moment', keys: ['m'], context: 'play', group: 'always', run: () => host.placeMark() },
    { id: 'observatory.toggle', label: () => (obs.open ? 'close the observatory' : 'observatory'), keys: ['o', '`'], context: 'play', group: 'always', run: () => obs.toggle() },
    // The same under every condition: a treatment is a way of drawing, and a blind session draws only what all counterparts share.
    { id: 'view.treatment', label: () => (host.treatment() === 'afterimage' ? 'classic picture' : 'afterimage picture'), keys: ['v'], context: 'play', group: 'always', run: () => host.toggleTreatment() },
    { id: 'keys.toggle', label: () => (host.keysPinned() ? 'hide these keys' : 'keep these keys showing'), keys: ['?'], context: 'play', group: 'always', run: () => host.toggleKeys() },
    {
      id: 'dismiss',
      label: 'close',
      keys: ['Escape'],
      context: 'play',
      group: 'always',
      when: () => (host.somethingToDismiss() ? OK : no('nothing is open')),
      run: () => void host.dismiss(),
    },
  ];
}
