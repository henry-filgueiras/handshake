/**
 * Observable signatures of each counterpart: what an evaluator who sees only
 * who-played-what-when can measure. Run with `npm run signatures`.
 *
 * The participant is a scripted turn-taker cycling through three phrases, so
 * that copying, transposition and novelty are distinguishable.
 */
import { readFileSync } from 'node:fs';
import type { CounterpartSpec } from '../src/agents/factory';
import { parseRecording, replay } from '../src/core/recording';
import { commandsOf } from '../src/core/simulation';
import { observe } from '../src/eval/metrics';
import { TurnTaker, Wanderer } from '../src/eval/participants';
import { config, runSession, SITES } from './harness';

const yokeScript = commandsOf(replay(parseRecording(readFileSync('fixtures/convention-change.json', 'utf8'))).log);
const SPECS: CounterpartSpec[] = [{ kind: 'passive' }, { kind: 'echo' }, { kind: 'yoked', script: yokeScript }, { kind: 'adaptive' }];
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const TICKS = 18000;
const PHRASES = [
  [8, 10, 12],
  [14, 11, 9, 11],
  [4, 6],
];
const KEYS = ['responseRate', 'contingency', 'echoRate', 'transposedCopyRate', 'relatedRate', 'meanNovelty', 'overlapRate', 'tempoRatio'] as const;

function row(label: string, runs: ReturnType<typeof observe>[]): string {
  const cell = (key: (typeof KEYS)[number]): string => {
    const values = runs.map((r) => r[key]).filter((v): v is number => v !== null);
    if (values.length === 0) return '—';
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return `${mean.toFixed(2)} (${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)})`;
  };
  const sd = runs.map((r) => r.latency?.sdSeconds).filter((v): v is number => v !== undefined);
  const distinct = runs.map((r) => r.other.distinctPhrases);
  return `| ${label} | ${KEYS.map(cell).join(' | ')} | ${sd.length ? (sd.reduce((a, b) => a + b, 0) / sd.length).toFixed(2) : '—'} | ${Math.min(...distinct)}–${Math.max(...distinct)} |`;
}

console.log(`Turn-taking participant, three phrases in rotation, ${TICKS / 100} s, seeds ${SEEDS.join(',')}. mean (min–max)\n`);
console.log(`| counterpart | ${KEYS.join(' | ')} | latency sd (s) | distinct phrases |`);
console.log(`|---|${KEYS.map(() => '---').join('|')}|---|---|`);
for (const spec of SPECS) {
  const runs = SEEDS.map((seed) => {
    const human = new TurnTaker({ phrase: (turn) => ({ reeds: PHRASES[turn % PHRASES.length] as number[], ioi: 25, energy: 0.55 }), seed });
    return observe(runSession(config(seed, spec), human, TICKS).log, 0, TICKS);
  });
  console.log(row(spec.kind, runs));
}

console.log(`\nParticipant who ignores the counterpart (random notes), same length.\n`);
console.log(`| counterpart | ${KEYS.join(' | ')} | latency sd (s) | distinct phrases |`);
console.log(`|---|${KEYS.map(() => '---').join('|')}|---|---|`);
for (const spec of SPECS) {
  const runs = SEEDS.map((seed) => observe(runSession(config(seed, spec), new Wanderer(SITES, seed, 90), TICKS).log, 0, TICKS));
  console.log(row(spec.kind, runs));
}
