import { randomUUID } from 'node:crypto';
import { rename, stat, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const [releaseDir, currentLink] = process.argv.slice(2);
if (!releaseDir || !currentLink) throw new Error('Missing fixed release paths');
if (!(await stat(join(releaseDir, 'index.html'))).size) throw new Error('Release missing index.html');

const next = join(dirname(currentLink), `.next-${randomUUID()}`);
await symlink(releaseDir, next);
await rename(next, currentLink);
