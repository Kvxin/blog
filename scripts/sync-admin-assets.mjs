import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sourceDir = resolve(root, 'apps/admin/dist');
const targetDir = resolve(root, 'apps/web/public/admin');

if (!existsSync(resolve(sourceDir, 'index.html'))) {
  throw new Error(`Admin build output not found at ${sourceDir}. Run "pnpm build:admin" first.`);
}

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });
cpSync(sourceDir, targetDir, { recursive: true });
console.log(`Synced Admin SPA assets -> ${targetDir}`);
