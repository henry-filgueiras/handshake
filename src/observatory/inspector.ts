/**
 * The inspector answers six questions about one decision, using only records
 * the organism emitted when it made it:
 *
 *   1 what happened   2 what it observed   3 what it expected
 *   4 what alternatives it had   5 why it chose this   6 what it then learned
 *
 * Every number shown is read from a trace record or the event log. Nothing is
 * inferred here.
 */
import type { FrameBelief, PhraseNote, TraceDecision } from '../agents/trace';
import { FRAME_NAMES } from '../agents/trace';
import type { Shape } from '../agents/adaptive/shape';
import { TICK_HZ, type Tick } from '../core/time';
import { lowerBound, type LogIndex } from './logIndex';

export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
export const f2 = (x: number | null | undefined): string => (x === null || x === undefined || Number.isNaN(x) ? '—' : x.toFixed(2));
export const clock = (tick: Tick): string => {
  const s = tick / TICK_HZ;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
};

/** A small picture of a phrase: time →, position ↑. */
export function glyph(points: { t: number; y: number; long?: boolean }[], colour: string, rows: number): string {
  if (points.length === 0) return '';
  const w = 132;
  const h = 44;
  const tMin = points[0]!.t;
  const tMax = Math.max(tMin + 1, points[points.length - 1]!.t);
  const xs = (t: number): number => 8 + ((t - tMin) / (tMax - tMin)) * (w - 16) * (points.length > 1 ? 1 : 0);
  const ys = (y: number): number => h - 6 - (y / Math.max(1, rows - 1)) * (h - 12);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${xs(p.t).toFixed(1)},${ys(p.y).toFixed(1)}`).join('');
  const dots = points
    .map((p) => `<circle cx="${xs(p.t).toFixed(1)}" cy="${ys(p.y).toFixed(1)}" r="${p.long ? 3.6 : 2.6}" fill="${colour}"/>`)
    .join('');
  return `<svg class="glyph" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${line}" fill="none" stroke="${colour}" stroke-opacity="0.35"/>${dots}</svg>`;
}

export const notesGlyph = (notes: readonly PhraseNote[], colour: string, rows: number): string =>
  glyph(notes.map((n) => ({ t: n.tick, y: n.site, long: n.long })), colour, rows);

export function shapeGlyph(shape: Shape, colour: string, rows: number): string {
  let t = 0;
  let y = shape.anchor;
  const pts = [{ t, y, long: shape.longs[0] }];
  shape.intervals.forEach((d, i) => {
    t += shape.rhythm[i] ?? 1;
    y += d;
    pts.push({ t, y, long: shape.longs[i + 1] });
  });
  return glyph(pts.map((p) => ({ ...p, y: Math.min(rows - 1, Math.max(0, p.y)) })), colour, rows);
}

const beliefText = (b: FrameBelief): string => FRAME_NAMES.map((f) => `${f} ${f2(b[f])}`).join(' · ');

function optionsTable(d: TraceDecision): string {
  const rows = d.options
    .map((o) => {
      const cls = o.strategy === d.chosen ? 'chosen' : o.available ? '' : 'unavailable';
      if (!o.available) {
        return `<tr class="${cls}"><td>${o.strategy}</td><td colspan="8">unavailable — ${esc(o.unavailableBecause ?? '')}</td></tr>`;
      }
      return `<tr class="${cls}"><td>${o.strategy}</td><td>${f2(o.q)}</td><td>${o.uses}</td><td>+${f2(o.exploreBonus)}</td><td>−${f2(o.motorCost)}</td><td>−${f2(o.habit)}</td><td>−${f2(o.frameDiscount)}</td><td>${f2(o.utility)}</td><td>${(o.probability * 100).toFixed(1)}%</td></tr>`;
    })
    .join('');
  return `<table class="obs-table"><thead><tr><th>strategy</th><th title="learned value in this context">value</th><th title="times chosen in this context before now">uses</th><th title="bonus for rarely tried strategies">explore</th><th title="stamina cost, weighted">motor</th><th title="penalty for recent use">habit</th><th title="discount under the sampled frame">frame</th><th>utility</th><th title="softmax probability">p</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function renderDecision(index: LogIndex, decisionId: number, siteCount: number): string {
  const entry = index.decisions.find((d) => d.trace.decisionId === decisionId);
  if (!entry) return '<p class="obs-dim">That decision is not in the current log.</p>';
  const d = entry.trace;
  const tick = entry.tick;
  const phrase = d.phraseId !== null ? index.phrases.find((p) => p.trace.phraseId === d.phraseId) : undefined;
  const interp = d.phraseId !== null ? index.interprets.get(d.phraseId) : undefined;
  const expect = index.expects.get(decisionId);
  const outcome = index.outcomes.get(decisionId);
  const out: string[] = [];
  out.push(`<h3>decision #${decisionId} <span class="obs-dim">at ${clock(tick)} · ${d.trigger === 'initiative' ? 'on its own initiative' : 'in response to a phrase'}</span></h3>`);

  // 1 ---------------------------------------------------------------------
  out.push('<h4>1 · What happened</h4>');
  if (phrase) {
    const notes = phrase.trace.notes;
    const from = notes[0]!.tick;
    const to = notes[notes.length - 1]!.tick;
    const truth = index.impulses
      .slice(lowerBound(index.impulses, from - 5))
      .filter((e) => e.tick <= to + 5 && e.kind === 'onset' && e.source === 'human');
    out.push(
      `<div class="obs-pair"><div>${glyph(truth.map((e) => ({ t: e.tick, y: e.reed })), '#f6b266', siteCount)}<span>human frame — reeds ${truth.map((e) => e.reed).join(', ') || '—'}</span></div></div>`,
    );
    out.push(`<p>The participant played ${truth.length} note${truth.length === 1 ? '' : 's'} between ${clock(from)} and ${clock(to)}; ground truth from the event log, in the participant's own frame.</p>`);
  } else if (d.hazard) {
    out.push(`<p>Nothing. ${d.hazard.silenceSeconds.toFixed(1)} s had passed since the last event on the substrate.</p>`);
  }

  // 2 ---------------------------------------------------------------------
  out.push('<h4>2 · What the organism observed</h4>');
  if (phrase) {
    const notes = phrase.trace.notes;
    const percepts = index.percepts
      .slice(lowerBound(index.percepts, notes[0]!.tick - 5))
      .filter((p) => p.tick <= notes[notes.length - 1]!.tick + 5);
    const blurred = percepts.filter((p) => p.trace.quality === 'blurred').length;
    const missed = percepts.filter((p) => p.trace.quality === 'missed').length;
    out.push(
      `<div class="obs-pair"><div>${notesGlyph(notes, '#c4d0d8', siteCount)}<span>organism frame — sites ${notes.map((n) => n.site + (n.long ? '⁺' : '')).join(', ')}</span></div></div>`,
    );
    out.push(
      `<p>Phrase #${phrase.trace.phraseId}: ${notes.length} perceived onset${notes.length === 1 ? '' : 's'}, closed by ${phrase.trace.closedBy}${phrase.trace.closedBy === 'gap' ? ` after ${phrase.trace.gapTicks} ticks of silence` : ' (working memory full)'}. ${blurred} mislocated, ${missed} below threshold and never heard.</p>`,
    );
    if (interp) {
      const rows = interp.trace.candidates
        .slice(0, 5)
        .map((c) => `<tr class="${c.similarity >= interp.trace.matchThreshold ? 'chosen' : ''}"><td>#${c.motifId}</td><td>${f2(c.similarity)}</td></tr>`)
        .join('');
      out.push(
        `<p>Compared with memory (match ≥ ${f2(interp.trace.matchThreshold)}): taken as <b>${interp.trace.context}</b> — ${interp.trace.created ? `stored as new motif #${interp.trace.motifId}` : interp.trace.motifId === null ? 'like nothing in memory, and not stored (the motif store is held still)' : `recognised as motif #${interp.trace.motifId}`}${interp.trace.evictedMotifId !== null ? `; motif #${interp.trace.evictedMotifId} was forgotten to make room` : ''}.</p><table class="obs-table narrow"><thead><tr><th>motif</th><th>similarity</th></tr></thead><tbody>${rows}</tbody></table>`,
      );
    }
  } else {
    out.push('<p>No phrase from the other; context <b>silence</b>.</p>');
  }

  // 3 ---------------------------------------------------------------------
  out.push('<h4>3 · What it expected</h4>');
  out.push(`<p>Belief about the interaction when deciding: ${beliefText(d.frameBelief)}.</p>`);
  const answered = [...index.outcomes.values()].find((o) => d.phraseId !== null && o.trace.replyPhraseId === d.phraseId);
  if (answered) {
    out.push(
      `<p>This phrase was itself taken as the reply to decision #${answered.trace.decisionId} (${answered.trace.strategy}): similarity to what was predicted ${f2(answered.trace.similarityToPrediction)}, surprise ${f2(answered.trace.surprise)}.</p>`,
    );
  }
  if (expect) {
    const e = expect.trace;
    out.push(
      `<p>After playing, it expected a reply between ${clock(e.opensAt)} and ${clock(e.closesAt)} (learned latency ${(e.latencyMean / TICK_HZ).toFixed(2)} s ± ${(e.latencySd / TICK_HZ).toFixed(2)} s). Predicted content: ${e.predictedMotifId === null ? 'none' : `motif #${e.predictedMotifId}`} <span class="obs-dim">(${e.predictionSource === 'convention' ? 'from a learned convention' : e.predictionSource === 'repeat-last' ? 'assuming the other repeats what they last played' : 'no basis for a prediction'})</span>.</p>`,
    );
  } else if (d.chosen !== 'rest') {
    out.push('<p class="obs-dim">No expectation recorded yet (the phrase has not finished, or it was withdrawn before sounding).</p>');
  }

  // 4 ---------------------------------------------------------------------
  out.push('<h4>4 · What alternatives were available</h4>');
  out.push(optionsTable(d));

  // 5 ---------------------------------------------------------------------
  out.push('<h4>5 · Why this response</h4>');
  out.push(
    `<p>Frame sampled from the belief: <b>${d.actingFrame}</b> (draw ${f2(d.frameDraw)}). Strategy sampled from the probabilities above: <b>${d.chosen}</b> (draw ${f2(d.draw)}; p = ${((d.options.find((o) => o.strategy === d.chosen)?.probability ?? 0) * 100).toFixed(1)}%). Stamina ${f2(d.stamina)}.</p>`,
  );
  if (d.hazard) {
    out.push(`<p>Initiative hazard ${d.hazard.perSecond.toFixed(3)} /s after ${d.hazard.silenceSeconds.toFixed(1)} s of silence (value factor ${f2(d.hazard.valueFactor)}).</p>`);
  }
  if (d.plan.length > 0) {
    out.push(
      `<div class="obs-pair"><div>${glyph(d.plan.map((n) => ({ t: n.atTick, y: n.site, long: n.holdTicks > 0 })), '#68e2c8', siteCount)}<span>${esc(d.detail)} — sites ${d.plan.map((n) => n.site).join(', ')}, entering at ${clock(d.plan[0]!.atTick)}</span></div></div>`,
    );
  } else out.push(`<p>${esc(d.detail || 'No plan.')}</p>`);
  const yields = index.yields.filter((y) => y.trace.decisionId === decisionId);
  for (const y of yields) {
    out.push(
      `<p>At ${clock(y.tick)} the other began while notes remained. Frame sampled: <b>${y.trace.actingFrame}</b> (draw ${f2(y.trace.frameDraw)}) → ${y.trace.yielded ? `gave way, dropping ${y.trace.droppedNotes} note${y.trace.droppedNotes === 1 ? '' : 's'}` : 'kept playing'}.</p>`,
    );
  }

  // 6 ---------------------------------------------------------------------
  out.push('<h4>6 · What it subsequently learned</h4>');
  if (outcome) {
    const o = outcome.trace;
    out.push(
      `<p>${o.replied ? `The other replied${o.overlapped ? ', cutting across the phrase' : ''}${o.latencyTicks !== null ? ` ${(o.latencyTicks / TICK_HZ).toFixed(2)} s after it ended` : ''}${o.latencyZ !== null ? ` (z = ${f2(o.latencyZ)} against the expected latency)` : ''}.` : 'No reply came within the window.'} ${o.replied ? `Similarity of the reply to its own phrase ${f2(o.similarityToOwn)}, to its prediction ${f2(o.similarityToPrediction)}; surprise ${f2(o.surprise)} → ` : ''}reward <b>${f2(o.reward)}</b>.</p>`,
    );
    out.push(`<p>Value of <b>${o.strategy}</b> in context <b>${o.context}</b>: ${f2(o.qBefore)} → ${f2(o.qAfter)}.</p>`);
    if (o.conventionNotes.length) out.push(`<p>Conventions: ${o.conventionNotes.map(esc).join('; ')}.</p>`);
    const frames = index.frames.slice(lowerBound(index.frames, tick)).filter((f) => f.tick <= outcome.tick);
    if (frames.length) {
      out.push(
        `<table class="obs-table"><thead><tr><th>at</th><th>evidence</th><th>belief after</th></tr></thead><tbody>${frames
          .map((f) => `<tr><td>${clock(f.tick)}</td><td>${esc(f.trace.evidence)}</td><td>${beliefText(f.trace.after)}</td></tr>`)
          .join('')}</tbody></table>`,
      );
    }
  } else if (d.chosen === 'rest') {
    out.push('<p>Nothing: staying silent has no outcome to learn from (its value is fixed).</p>');
  } else {
    out.push('<p class="obs-dim">Outcome not known yet at this point in the session.</p>');
  }
  return out.join('');
}
