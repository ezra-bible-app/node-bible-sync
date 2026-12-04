#!/usr/bin/env node

/* Fetch the same BibleSync revision for every platform without modifying an
 * existing checkout. The build may be retried after an interrupted download.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPOSITORY = 'https://github.com/karlkleinpaste/biblesync.git';
const REVISION = 'f388207c3ddc8c9cd28265dc3255ec0b79d6fbd9'; // 2.2.0
const destination = path.resolve(__dirname, '..', 'biblesync');

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${(result.stderr || '').trim()}`);
  }
  return result.stdout.trim();
}

function verifyCheckout(dir) {
  const revision = git(['-C', dir, 'rev-parse', 'HEAD']);
  if (revision !== REVISION) {
    throw new Error(`BibleSync checkout at ${dir} is ${revision}, expected ${REVISION}; it was not modified`);
  }
  if (git(['-C', dir, 'status', '--porcelain', '--untracked-files=all'])) {
    throw new Error(`BibleSync checkout at ${dir} has local changes; it was not modified`);
  }
}

function fetchBibleSync() {
  if (fs.existsSync(destination)) {
    verifyCheckout(destination);
    return;
  }

  const temporary = fs.mkdtempSync(path.join(path.dirname(destination), '.biblesync-fetch-'));
  const checkout = path.join(temporary, 'source');
  try {
    git(['clone', '--no-checkout', '--', REPOSITORY, checkout]);
    git(['-C', checkout, 'checkout', '--detach', REVISION]);
    verifyCheckout(checkout);
    fs.renameSync(checkout, destination);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    fetchBibleSync();
  } catch (error) {
    console.error(`Unable to fetch BibleSync: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { fetchBibleSync };
