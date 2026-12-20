// One place that decides which browser the tools drive.
//
//   HANDSHAKE_BROWSER=chromium   Playwright's own Chromium (npm run browser:install). CI uses this,
//                                so a run never depends on whatever Chrome the machine happens to have.
//   HANDSHAKE_BROWSER=chrome     the installed Google Chrome (also: msedge, chrome-beta, …)
//   unset                        Playwright's Chromium if it is installed, otherwise installed Chrome
import { chromium } from 'playwright-core';

const ARGS = ['--autoplay-policy=no-user-gesture-required'];

export async function launchBrowser() {
  const wanted = process.env.HANDSHAKE_BROWSER;
  if (wanted && wanted !== 'chromium') return chromium.launch({ channel: wanted, headless: true, args: ARGS });
  try {
    return await chromium.launch({ headless: true, args: ARGS });
  } catch (error) {
    const missing = /Executable doesn't exist|browserType\.launch.*install/s.test(String(error?.message));
    if (wanted === 'chromium' || !missing) throw error;
    try {
      return await chromium.launch({ channel: 'chrome', headless: true, args: ARGS });
    } catch {
      throw new Error(
        'No browser to drive. Run `npm run browser:install` (downloads Playwright\'s Chromium), ' +
          'or install Google Chrome, or set HANDSHAKE_BROWSER to a channel that exists on this machine.',
      );
    }
  }
}
