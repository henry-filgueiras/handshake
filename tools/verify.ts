/**
 * Verify recordings from the command line, with the simulation in this checkout.
 *
 *   npm run verify -- path/to/recording.json [more.json …]
 *   npm run verify -- recording.json --audit audit.json [--traces all|decisions|none]
 *   npm run verify -- --identity          print this checkout's simulation and build identity
 *   npm run verify -- fixtures/*.json --strict
 *
 * Exit status: 0 if every file replays to its recorded digest, 1 if any does
 * not, 2 if any cannot be read. With --strict, a recording whose provenance is
 * stated and differs from this checkout also fails even if it reproduces.
 *
 * This is the recovery tool: check out the commit a recording names, `npm ci`,
 * and run this (docs/recordings.md).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { behaviourFingerprint } from '../src/core/fingerprint';
import { describeBuild, describeSim, SIM_IDENTITY } from '../src/core/identity';
import { SIM_MANIFEST } from '../src/core/manifest';
import { assess } from '../src/core/provenance';
import { parseRecording, RecordingError } from '../src/core/recording';
import { buildAudit, stringifyAudit, type TraceLevel } from '../src/eval/audit';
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
const auditPath = take('audit');
const traces = (take('traces') ?? 'decisions') as TraceLevel;
const strict = has('strict');

console.log(`this checkout: ${describeBuild(build)} · ${describeSim(SIM_IDENTITY)}`);

if (has('identity')) {
  const fp = behaviourFingerprint();
  const entry = SIM_MANIFEST[SIM_IDENTITY.behaviour];
  console.log(`behaviour fingerprint ${fp.fingerprint}`);
  for (const r of fp.runs) console.log(`  ${r.digest}  ${r.name}`);
  const ok = entry && entry.fingerprint === fp.fingerprint && entry.params === SIM_IDENTITY.params;
  console.log(
    entry
      ? `manifest entry for behaviour ${SIM_IDENTITY.behaviour}: params ${entry.params}, fingerprint ${entry.fingerprint} — ${ok ? 'matches' : 'DOES NOT MATCH this code'}`
      : `no manifest entry for behaviour ${SIM_IDENTITY.behaviour}`,
  );
  if (argv.length === 0) process.exit(ok ? 0 : 1);
}

if (argv.length === 0) {
  console.error('usage: npm run verify -- <recording.json…> [--audit out.json] [--traces all|decisions|none] [--strict] [--identity]');
  process.exit(2);
}
if (auditPath && argv.length !== 1) {
  console.error('--audit takes exactly one recording');
  process.exit(2);
}

let worst = 0;
for (const file of argv) {
  try {
    const recording = parseRecording(readFileSync(file, 'utf8'));
    const a = assess(recording);
    const failed = a.exploratory || (strict && a.identity === 'mismatch');
    console.log(`\n${failed ? 'FAIL' : 'ok  '}  ${file}`);
    console.log(`      ${a.status}: ${a.headline}`);
    for (const line of a.detail) console.log(`      ${line}`);
    const marks = recording.annotations?.marks.length ?? 0;
    console.log(`      ${recording.config.counterpart.kind} · seed ${recording.config.seed} · ${recording.config.mapping} · ${(recording.endTick / 100).toFixed(2)} s · ${recording.inputs.length} inputs · ${marks} mark${marks === 1 ? '' : 's'} · schema ${recording.version}`);
    if (failed) worst = Math.max(worst, 1);
    if (auditPath) {
      const text = stringifyAudit(buildAudit(recording, { traces, engine: `node ${process.version}` }));
      writeFileSync(auditPath, text);
      console.log(`      audit written to ${auditPath} (${(text.length / 1024).toFixed(0)} kB)`);
    }
  } catch (error) {
    worst = 2;
    console.log(`\nFAIL  ${file}`);
    console.log(`      ${error instanceof RecordingError ? `${error.code}: ${error.message}` : String(error)}`);
  }
}
process.exit(worst);
