/** Build identity for scripts run through tsx, which have no Vite `define`. */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setBuildIdentity, type BuildIdentity } from '../../src/core/identity';

export function identifyBuild(): BuildIdentity {
  const git = (args: string): string | null => {
    try {
      return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      return null;
    }
  };
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  const identity: BuildIdentity = { app: pkg.version, commit: git('rev-parse HEAD') || 'unknown' };
  if (git('status --porcelain')) identity.dirty = true;
  setBuildIdentity(identity);
  return identity;
}
