/**
 * Ghost Twin from the command line, with the simulation in this checkout.
 *
 *   npm run ghost -- recording.json                         compare Original with every variant
 *   npm run ghost -- recording.json --variants original,frozen-policy,redraw
 *   npm run ghost -- recording.json --out comparison.json   also write the comparison recipe (+ --embed to include the recording)
 *   npm run ghost -- recording.json --verify comparison.json   follow a recipe again and check it finds the same
 *   npm run ghost -- --list                                 the variants and exactly what each holds
 *
 * Exit status: 0 on success (and, with --verify, if everything matches), 1 if
 * verification fails, 2 if a file cannot be read or compared.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { INTERVENTION_FLAGS, FLAG_SEMANTICS, VARIANTS } from '../src/agents/interventions';
import { describeBuild, describeSim, SIM_IDENTITY } from '../src/core/identity';
import { parseRecording } from '../src/core/recording';
import { exportComparison, isMeaningful, runComparison, stringifyComparison, verifyComparison } from '../src/eval/comparison';
import { resolveVariants } from '../src/eval/twins';
import { identifyBuild } from './lib/build';

const build = identifyBuild();
const argv = process.argv.slice(2);
const take = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv.splice(i, 2)[1] : undefined;
};
const has = (name: string): boolean => {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0) argv.splice(i, 1);
  return i >= 0;
};
const variantList = take('variants');
const outPath = take('out');
const verifyPath = take('verify');
const embed = has('embed');

console.log(`this checkout: ${describeBuild(build)} · ${describeSim(SIM_IDENTITY)}`);

if (has('list')) {
  for (const v of VARIANTS) {
    console.log(`\n${v.id}  —  ${v.label}  [${v.role}]`);
    console.log(`  interventions: ${JSON.stringify(v.interventions)}`);
    console.log(`  changes:  ${v.changes}`);
    console.log(`  retains:  ${v.retains}`);
    console.log(`  coupled:  ${v.coupled}`);
  }
  console.log('\nswitches:');
  for (const flag of [...INTERVENTION_FLAGS, 'redraw'] as const) console.log(`  ${flag.padEnd(20)} ${FLAG_SEMANTICS[flag]}`);
  process.exit(0);
}

const file = argv[0];
if (!file) {
  console.error('usage: npm run ghost -- <recording.json> [--variants a,b,…] [--out comparison.json [--embed]] [--verify comparison.json] | --list');
  process.exit(2);
}

try {
  const recording = parseRecording(readFileSync(file, 'utf8'));
  if (verifyPath) {
    const report = verifyComparison(JSON.parse(readFileSync(verifyPath, 'utf8')), recording);
    for (const c of report.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}  —  ${c.detail}`);
    console.log(report.ok ? '\nThe recipe, followed again, finds what the file says.' : '\nThe recipe, followed again, does NOT find what the file says.');
    process.exit(report.ok ? 0 : 1);
  }
  const variants = resolveVariants(variantList ? variantList.split(',').map((s) => s.trim()) : VARIANTS.map((v) => v.id), VARIANTS);
  const result = runComparison(recording, variants);
  const { set, reference } = result;
  console.log(`\n${file}: seed ${recording.config.seed} · ${recording.config.mapping} · ${(recording.endTick / 100).toFixed(1)} s · ${set.human.length} notes by the participant`);
  console.log(set.sourceCheck.reproduced ? `source reproduces (digest ${set.sourceCheck.replayed})` : `SOURCE DOES NOT REPRODUCE (${set.sourceCheck.replayed}, recorded ${set.sourceCheck.recorded}): every twin is an exploratory replay`);
  console.log(`reference: ${reference.variant.label} — ${reference.notes.length} notes, ${reference.decisions.length} decisions`);
  const s = result.sensitivity;
  console.log(`local sensitivity (strategy values → priors, same draws): ${s.changed} of ${s.decisions} selections would change${s.firstChangedAtSeconds === null ? '' : `, first at ${s.firstChangedAtSeconds.toFixed(2)} s`}`);
  for (const c of result.pairs) {
    const run = set.runs.find((r) => r.variant.id === c.b)!;
    console.log(`\n${run.variant.label}  (${run.variant.id}; ${JSON.stringify(run.variant.interventions)})`);
    console.log(`  ${run.notes.length} notes · ${c.identical ? 'identical in everything recorded' : isMeaningful(c) ? 'meaningful divergence' : run.digest === reference.digest ? 'same notes; internal differences only' : 'notes differ only within the matching tolerance'}`);
    console.log(`  agreement ${c.match.agreement === null ? '—' : c.match.agreement.toFixed(2)} (exact ${c.match.exact}, near ${c.match.near}, only reference ${c.match.onlyA}, only twin ${c.match.onlyB})${c.phases.after === null ? '' : ` · after the first different note ${c.phases.after.toFixed(2)}`}`);
    for (const l of c.landmarks) console.log(`  ${l.seconds.toFixed(2).padStart(7)} s  ${l.kind.padEnd(14)} ${l.headline}`);
    if (c.attribution) console.log(`  attribution: ${c.attribution.verdict}`);
  }
  if (outPath) {
    const text = stringifyComparison(exportComparison(result, { embed, engine: `node ${process.version}` }));
    writeFileSync(outPath, text);
    console.log(`\ncomparison written to ${outPath} (${(text.length / 1024).toFixed(0)} kB${embed ? ', recording embedded' : ', recording not copied'})`);
  }
} catch (error) {
  console.error(`\nFAIL  ${file}\n      ${(error as Error).message}`);
  process.exit(2);
}
