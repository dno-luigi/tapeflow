// Puts the standalone card into the web build.
//
// The card is plain HTML/CSS/JS with no imports, so it does not go through the
// Expo export — it is copied in beside the app, where the Worker's ASSETS
// binding already serves it at /card/. A build that forgot this step would
// deploy an app whose card 404s into the SPA shell, which looks like a card and
// behaves like a page reload, so the copy is part of build:web rather than a
// thing to remember.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, 'web', 'card');
const build = join(root, 'dist');
const target = join(build, 'card');

if (!existsSync(source)) {
  console.error(`no card to copy: ${source} is missing`);
  process.exit(1);
}
if (!existsSync(build)) {
  console.error(`no web build: ${build} is missing — run the export first`);
  process.exit(1);
}

// A stale card is worse than no card: an old face would keep being served after
// the source changed.
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });

console.log('card: copied to dist/card (/card/)');
