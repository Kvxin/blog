const assert = require('node:assert/strict');
const { mkdtemp, mkdir, writeFile, symlink, readlink, utimes, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { PublishingService } = require('../dist/modules/publishing/publishing.service');

async function makeTempRoot() {
  return mkdtemp(join(tmpdir(), 'blog-publishing-test-'));
}

function makeConfig(root, keepReleases = 2) {
  return {
    getOrThrow: (key) => {
      if (key === 'PUBLISH_ROOT') return root;
      if (key === 'BLOG_SITE_URL') return 'https://kvxin.top';
      if (key === 'BLOG_BASE_PATH') return '/';
      throw new Error(`Missing key ${key}`);
    },
    get: (key) => (key === 'PUBLISH_KEEP_RELEASES' ? keepReleases : undefined),
  };
}

test('pruneReleases keeps newest N releases, always protects current symlink target, and ignores non-release entries', async () => {
  const root = await makeTempRoot();
  try {
    const releasesDir = join(root, 'releases');
    await mkdir(releasesDir, { recursive: true });

    const dirs = ['rel-oldest-current', 'rel-2', 'rel-3', 'rel-newest'];
    for (let i = 0; i < dirs.length; i++) {
      const dir = join(releasesDir, dirs[i]);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'index.html'), `<html>${dirs[i]}</html>`);
      const ts = new Date(1_700_000_000_000 + i * 60_000);
      await utimes(dir, ts, ts);
    }
    await writeFile(join(releasesDir, 'notes.txt'), 'keep non-dir file');
    await symlink(join(releasesDir, 'rel-oldest-current'), join(releasesDir, 'current'));

    const service = new PublishingService({}, makeConfig(root, 2));
    const deleted = await service.pruneReleases(2);

    assert.deepEqual(deleted, ['rel-2']);
    assert.equal(await service.hasRelease('rel-oldest-current'), true);
    assert.equal(await service.hasRelease('rel-3'), true);
    assert.equal(await service.hasRelease('rel-newest'), true);
    assert.equal(await service.hasRelease('rel-2'), false);
    assert.equal((await stat(join(releasesDir, 'notes.txt'))).isFile(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rollback switches current symlink atomically, reads release.json counts, and enforces conflict/missing checks', async () => {
  const root = await makeTempRoot();
  try {
    const releasesDir = join(root, 'releases');
    const relA = join(releasesDir, 'rel-a');
    const relB = join(releasesDir, 'rel-b');
    await mkdir(relA, { recursive: true });
    await mkdir(relB, { recursive: true });
    await writeFile(join(relA, 'index.html'), '<html>A</html>');
    await writeFile(join(relA, 'release.json'), JSON.stringify({ jobId: 'rel-a', posts: 5, moments: 3 }));
    await writeFile(join(relB, 'index.html'), '<html>B</html>');
    await symlink(relB, join(releasesDir, 'current'));

    const created = [];
    const prisma = {
      publishJob: {
        create: async ({ data }) => {
          const row = { id: 'rollback-job-1', createdAt: new Date(), ...data };
          created.push(row);
          return row;
        },
      },
    };
    const service = new PublishingService(prisma, makeConfig(root, 5));

    const job = await service.rollback('rel-a', '回退测试');
    assert.equal(job.status, 'SUCCEEDED');
    assert.equal(job.releaseId, 'rel-a');
    assert.equal(job.postCount, 5);
    assert.equal(job.momentCount, 3);
    assert.equal(job.releaseAvailable, true);
    assert.match(job.log, /rel-b -> rel-a/);
    assert.equal(await readlink(join(releasesDir, 'current')), relA);
    assert.equal(created.length, 1);

    await assert.rejects(service.rollback('rel-a'), { status: 409 });
    await assert.rejects(service.rollback('missing-release'), { status: 404 });

    service.running = true;
    await assert.rejects(service.rollback('rel-b'), { status: 409 });
    service.running = false;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
