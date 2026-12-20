# 0008 — Deployment: GitHub Pages from the tested build; relative base

_2026-12-19._

**Decision.** One workflow (`.github/workflows/ci.yml`) validates every push
and pull request and, for `main`, deploys to GitHub Pages the *same* `dist/`
that the browser checks just exercised. The build uses Vite `base: './'`.

**Why one workflow.** "Deploy after successful checks" is then a `needs:`
edge rather than a second workflow triggered by the first; the artifact that
is published is byte-for-byte the one that was tested; and there is one place
to read. Pull requests run `validate` only: the deploy job and the Pages
artifact upload are both conditional on `main`, and only the deploy job holds
`pages: write` and `id-token: write` (the workflow default is
`contents: read`). Runs for the same pull request cancel each other; runs on
`main` do not, and deployments queue in the `pages` group, so a deployment is
never cancelled half-way.

**Why a relative base rather than `/handshake/`.** The application is one
page with no client-side routes. With relative asset URLs the same build
works at `https://henry-filgueiras.github.io/handshake/`, under a fork's
different name, on a custom domain and at the root of `vite preview`, and
local development needs no flag. The risk of a relative base is that nothing
then *forces* the subpath to be tested. So the browser checks do not use
`vite preview`: `tools/lib/serve.mjs` serves `dist/` under `/handshake/`
exactly as Pages does, 404s anything outside it, and the run fails if any
request left that path or failed. That check found nothing to fix — fixtures
are bundled through `import.meta.glob`, the evaluator's entry points are
query parameters on the same page, and no URL is constructed from an
absolute path — but it is what would catch a regression.

**Browser tooling.** Checks previously needed a dev server (they imported
`/src/*.ts` in the page) and the developer's Google Chrome
(`channel: 'chrome'`). They now run against the production build, take the
pure modules they need from `window.__handshake.lab`, and use Playwright's
own Chromium (`npm run browser:install`; CI sets `HANDSHAKE_BROWSER=chromium`
so it can never silently use the runner's Chrome). `playwright-core` is kept
rather than `@playwright/test`: the checks are one script and a runner would
be the larger dependency.

**Node.** `.nvmrc` pins 26 (the current LTS line, and what the fixtures were
generated with); `engines` allows ≥ 22. `npm ci` installs from the lockfile.

**Build identity.** `vite.config.ts` injects `{app, commit, dirty}` as
`__HANDSHAKE_BUILD__`. No build timestamp: two builds of one commit are
identical.

**Not chosen.** `actions/configure-pages` (only needed to discover the base
path, which a relative base makes unnecessary); a `gh-pages` branch
(generated files in history); third-party deploy actions.

**Repository setting this depends on.** Settings → Pages → Source: *GitHub
Actions* (set on 2026-12-19 through the API).
