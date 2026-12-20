import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs: one build works at https://<user>.github.io/handshake/,
  // at a fork's different path, and at the root of `vite preview`. See ADR 0008.
  base: './',
  server: { host: true, port: 5173 },
  build: { target: 'es2022' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
