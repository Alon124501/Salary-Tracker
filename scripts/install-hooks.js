// Runs on `npm install` (root "prepare"). Points git at the tracked .githooks/
// folder so the pre-push check is active on every clone. No-op outside a git
// checkout (e.g. the Vercel build).
const { execSync } = require('child_process');
if (process.env.VERCEL || process.env.CI) process.exit(0);
try {
  execSync('git rev-parse --git-dir', { stdio: 'ignore' });
  execSync('git config core.hooksPath .githooks');
} catch {
  // not a git checkout: nothing to install
}
