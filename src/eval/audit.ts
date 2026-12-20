/**
 * The audit export: one self-describing file from which an independent
 * auditor can investigate an encounter without the conversation it came from.
 *
 * An ordinary recording stays small because it stores only causes. This is
 * the explicit, larger companion: the recording, plus what this build
 * regenerates from it, plus summaries — each labelled by how far it can be
 * trusted:
 *
 *   authoritative  what was recorded: the recording itself, marks and notes
 *   regenerated    produced by replaying the recording in the exporting build;
 *                  it is the original's behaviour only if `verification.digest.match`
 *   derived        computed from the regenerated log by the exporter's metrics
 *
 * Format and field reference: docs/recordings.md.
 */
import type { TraceRecord } from '../agents/trace';
import { buildIdentity, SIM_IDENTITY, type BuildIdentity, type SimIdentity } from '../core/identity';
import type { Mark } from '../core/marks';
import { assess, type Assessment } from '../core/provenance';
import { AUDIT_FORMAT, behaviourDigest, replay, type Recording } from '../core/recording';
import type { SimEvent } from '../core/simulation';
import { TICK_HZ, type Tick } from '../core/time';
import { internals, observe, transcript, type InternalStats, type ObservableStats } from './metrics';

export const AUDIT_VERSION = 1;

/**
 * Which trace records to include.
 *   'decisions' (default) everything the organism recorded about phrases, interpretation, beliefs,
 *                         decisions, expectations and outcomes — but not the two high-volume kinds
 *   'all'                 also each percept and the 4 Hz state samples
 *   'none'                impulses and commands only
 */
export type TraceLevel = 'decisions' | 'all' | 'none';

export interface AuditOptions {
  traces?: TraceLevel;
  /** Seconds of transcript given either side of each mark. */
  markContextSeconds?: number;
  exportedAt?: string;
  engine?: string;
}

/** A regenerated event, flattened: `t` is the tick, `s` seconds; a trace record's own fields follow. */
export type AuditEvent =
  | { t: Tick; s: number; type: 'impulse'; who: 'participant' | 'counterpart'; kind: 'onset' | 'release'; reed: number; site: number; energy: number; ref: number }
  | { t: Tick; s: number; type: 'command'; id: number; atTick: Tick; reed: number; site: number; energy: number; holdTicks: number }
  | ({ t: Tick; s: number; type: 'trace' } & TraceRecord);

export interface AuditMark extends Mark {
  atSeconds: number;
  /** Derived: what both parties played around the mark. */
  around: string;
  /** Derived: the organism's decision nearest the mark, if it made any (regenerated). */
  nearestDecision: { atSeconds: number; decisionId: number; context: string; chose: string; detail: string; actingFrame: string } | null;
}

export interface Audit {
  format: typeof AUDIT_FORMAT;
  version: number;
  guide: string[];
  provenance: Record<string, 'authoritative' | 'regenerated' | 'derived' | 'authoritative + derived'>;
  exportedAt: string;
  exportedBy: { sim: SimIdentity; build: BuildIdentity; engine: string | null };
  verification: Assessment;
  session: {
    counterpart: string;
    seed: number;
    mapping: string;
    siteCount: number;
    clock: { tickHz: number; endTick: Tick; durationSeconds: number; note: string };
    inputs: number;
    blindToParticipant: boolean;
    branchedFrom: Recording['meta']['branchedFrom'] | null;
    label: string | null;
    recordedAt: string | null;
  };
  marks: AuditMark[];
  summary: {
    observable: Omit<ObservableStats, 'pairs'>;
    internal: InternalStats | null;
    transcript: string;
  };
  recording: Recording;
  regenerated: {
    basis: string;
    traceLevel: TraceLevel;
    counts: Record<string, number>;
    omitted: Record<string, number>;
    events: AuditEvent[];
  };
}

const HIGH_VOLUME = new Set(['percept', 'state']);
const sec = (tick: Tick): number => Math.round((tick / TICK_HZ) * 100) / 100;

function flatten(e: SimEvent): AuditEvent {
  if (e.type === 'impulse') {
    return { t: e.tick, s: sec(e.tick), type: 'impulse', who: e.source === 'human' ? 'participant' : 'counterpart', kind: e.kind, reed: e.reed, site: e.site, energy: e.energy, ref: e.ref };
  }
  if (e.type === 'command') {
    return { t: e.tick, s: sec(e.tick), type: 'command', id: e.id, atTick: e.atTick, reed: e.reed, site: e.site, energy: e.energy, holdTicks: e.holdTicks };
  }
  return { t: e.tick, s: sec(e.tick), type: 'trace', ...e.trace };
}

/** Build an audit of `recording` by replaying it in this build. Pure: the recording is not modified. */
export function buildAudit(recording: Recording, options: AuditOptions = {}): Audit {
  const level = options.traces ?? 'decisions';
  const log = replay(recording).log;
  const verification = assess(recording, behaviourDigest(log));
  const end = recording.endTick;
  const context = Math.round((options.markContextSeconds ?? 8) * TICK_HZ);

  const counts: Record<string, number> = {};
  const omitted: Record<string, number> = {};
  const events: AuditEvent[] = [];
  const decisions: { tick: Tick; decisionId: number; context: string; chosen: string; detail: string; actingFrame: string }[] = [];
  for (const e of log) {
    const kind = e.type === 'trace' ? e.trace.kind : e.type;
    if (e.type === 'trace' && e.trace.kind === 'decision') {
      decisions.push({ tick: e.tick, decisionId: e.trace.decisionId, context: e.trace.context, chosen: e.trace.chosen, detail: e.trace.detail, actingFrame: e.trace.actingFrame });
    }
    const keep = e.type !== 'trace' || level === 'all' || (level === 'decisions' && !HIGH_VOLUME.has(kind));
    if (keep) {
      counts[kind] = (counts[kind] ?? 0) + 1;
      events.push(flatten(e));
    } else omitted[kind] = (omitted[kind] ?? 0) + 1;
  }

  const marks: AuditMark[] = (recording.annotations?.marks ?? []).map((m) => {
    let nearest: (typeof decisions)[number] | null = null;
    for (const d of decisions) if (!nearest || Math.abs(d.tick - m.tick) < Math.abs(nearest.tick - m.tick)) nearest = d;
    return {
      ...m,
      atSeconds: sec(m.tick),
      around: transcript(log, Math.max(0, m.tick - context), m.tick + context, 40),
      nearestDecision: nearest
        ? { atSeconds: sec(nearest.tick), decisionId: nearest.decisionId, context: nearest.context, chose: nearest.chosen, detail: nearest.detail, actingFrame: nearest.actingFrame }
        : null,
    };
  });

  const { pairs: _pairs, ...observable } = observe(log, 0, end);
  const internal = internals(log, 0, end);
  const basis = verification.digest.match
    ? 'Replayed by exportedBy; the behavioural digest matches the recording, so these impulses and commands are the recorded behaviour.'
    : 'Replayed by exportedBy; the behavioural digest does NOT match the recording. This is how the exporting build responds to the recorded inputs, not what happened in the recorded session.';

  return {
    format: AUDIT_FORMAT,
    version: AUDIT_VERSION,
    guide: [
      'Handshake audit export. Field reference: docs/recordings.md in the source repository.',
      'Read `verification` first: it says whether anything under `regenerated` and `summary` describes the recorded session or only an exploratory replay of its inputs.',
      '`recording` is authoritative and is exactly what the application imports; this whole file can be imported too.',
      '`marks` are a person\'s bookmarks, referred to as @m<number>; their notes are the person\'s own words. `around` and `nearestDecision` are derived context, not their interpretation.',
      'Times: `t`/tick are logical simulation ticks (session.clock.tickHz per second, starting at 0); `s`/atSeconds are the same instants in seconds. No wall-clock time enters the simulation.',
      'Reeds are numbered 0 (lowest) upward in the participant\'s frame; sites are the same positions in the organism\'s frame (related by session.mapping).',
      'In `regenerated.events` each line is one event in simulation order. type "impulse": a note began or ended; "command": the counterpart committed to a future note; "trace": the organism\'s own record of a computation, made at that tick (kinds: phrase, interpret, frame, decision, expect, outcome, yield, accompany; and percept, state when traceLevel is "all").',
      'Non-finite numbers, which JSON cannot carry, are written as the strings "Infinity", "-Infinity" and "NaN".',
    ],
    provenance: {
      recording: 'authoritative',
      marks: 'authoritative + derived',
      session: 'derived',
      verification: 'regenerated',
      regenerated: 'regenerated',
      summary: 'derived',
    },
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    exportedBy: { sim: { ...SIM_IDENTITY }, build: { ...buildIdentity() }, engine: options.engine ?? null },
    verification,
    session: {
      counterpart: recording.config.counterpart.kind,
      seed: recording.config.seed,
      mapping: recording.config.mapping,
      siteCount: recording.config.siteCount,
      clock: {
        tickHz: recording.sim?.tickHz ?? TICK_HZ,
        endTick: end,
        durationSeconds: sec(end),
        note: recording.sim ? 'tickHz as recorded' : 'tickHz assumed from the exporting build; the recording predates recorded identity',
      },
      inputs: recording.inputs.length,
      blindToParticipant: recording.meta.blind === true,
      branchedFrom: recording.meta.branchedFrom ?? null,
      label: recording.meta.label ?? null,
      recordedAt: recording.meta.createdAt ?? null,
    },
    marks,
    summary: { observable, internal: internal.decisions === 0 && internal.frames === null ? null : internal, transcript: transcript(log, 0, end, 2000) },
    recording,
    regenerated: { basis, traceLevel: level, counts, omitted, events },
  };
}

const safe = (_key: string, value: unknown): unknown => (typeof value === 'number' && !Number.isFinite(value) ? String(value) : value);

/**
 * Serialise an audit for people and tools alike: the small sections indented,
 * every bulk list (inputs, events) one item per line, so `grep`, `head` and a
 * line-oriented reader all work on a file of several megabytes.
 */
export function stringifyAudit(audit: Audit): string {
  const lines = (items: readonly unknown[], indent: string): string =>
    items.length === 0 ? '[]' : `[\n${items.map((i) => indent + '  ' + JSON.stringify(i, safe)).join(',\n')}\n${indent}]`;
  const { recording, regenerated, ...head } = audit;
  const { inputs, config, ...recordingRest } = recording;
  const { events, ...regeneratedRest } = regenerated;
  const script = config.counterpart.kind === 'yoked' ? config.counterpart.script : null;
  const configText = script
    ? JSON.stringify({ ...config, counterpart: { kind: 'yoked', script: '@@SCRIPT@@' } }, safe).replace('"@@SCRIPT@@"', lines(script, '    '))
    : JSON.stringify(config, safe);
  const body = JSON.stringify(head, safe, 2).replace(/\n\}$/, '');
  const recordingText = JSON.stringify(recordingRest, safe, 2)
    .replace(/\n/g, '\n  ')
    .replace(/\n  \}$/, `,\n    "config": ${configText},\n    "inputs": ${lines(inputs, '    ')}\n  }`);
  const regeneratedText = JSON.stringify(regeneratedRest, safe, 2)
    .replace(/\n/g, '\n  ')
    .replace(/\n  \}$/, `,\n    "events": ${lines(events, '    ')}\n  }`);
  return `${body},\n  "recording": ${recordingText},\n  "regenerated": ${regeneratedText}\n}\n`;
}

/** A recording as text, non-finite numbers made explicit (none are expected; this keeps the promise honest). */
export const stringifyRecording = (recording: Recording): string => JSON.stringify(recording, safe);
