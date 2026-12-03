// Pre-deploy check: run by the pre-push hook and by `npm run check`.
// 1. Loads every backend module, which catches broken require paths, missing
//    exports used at load time, and syntax errors (`node -c` only catches the last).
// 2. Runs the unit tests (`npm test`, node:test under backend/test).
// 3. Builds the frontend, which catches JSX/import errors.
// Nothing here talks to Supabase: the clients are created with placeholder
// credentials and no query runs at load time.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'backend', 'src');

// index.js starts a server; db.js is dead node:sqlite legacy (see CLAUDE.md).
const SKIP = new Set(['index.js', 'db.js'].map((f) => path.join(srcDir, f)));

process.env.SUPABASE_URL ||= 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'placeholder';

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return jsFiles(p);
    return e.name.endsWith('.js') && !SKIP.has(p) ? [p] : [];
  });
}

let failed = false;
for (const file of jsFiles(srcDir)) {
  try {
    require(file);
  } catch (err) {
    failed = true;
    console.error(`✗ ${path.relative(root, file)}\n  ${err.message.split('\n')[0]}`);
  }
}
if (failed) {
  console.error('\nBackend load check failed.');
  process.exit(1);
}
console.log('✓ backend modules load');

try {
  execSync('npm test', { cwd: root, stdio: 'inherit' });
} catch {
  console.error('\nUnit tests failed.');
  process.exit(1);
}
console.log('✓ unit tests pass');

try {
  execSync('npm run build --prefix frontend', { cwd: root, stdio: 'inherit' });
} catch {
  console.error('\nFrontend build failed.');
  process.exit(1);
}
console.log('✓ frontend builds');
process.exit(0);
