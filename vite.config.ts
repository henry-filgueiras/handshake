import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

/** Build identity, injected as `__HANDSHAKE_BUILD__` (see src/core/identity.ts). */
function buildIdentity(): { app: string; commit: string; dirty?: boolean } {
  const git = (args: string): string | null => {
    try {
      return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      return null;
    }
  };
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
  const commit = git('rev-parse HEAD') || process.env.GITHUB_SHA || 'unknown';
  const identity: { app: string; commit: string; dirty?: boolean } = { app: pkg.version, commit };
  if (git('status --porcelain')) identity.dirty = true;
  return identity;
}

export default defineConfig({
  // Relative asset URLs: one build works at https://<user>.github.io/handshake/,
  // at a fork's different path, and at the root of `vite preview`. See ADR 0008.
  base: './',
  define: { __HANDSHAKE_BUILD__: JSON.stringify(buildIdentity()) },
  server: { host: true, port: 5173 },
  build: { target: 'es2022' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
