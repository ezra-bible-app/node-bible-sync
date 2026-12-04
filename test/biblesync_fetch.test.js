jest.mock('fs');
jest.mock('child_process');

const fs = require('fs');
const { spawnSync } = require('child_process');
const { fetchBibleSync } = require('../scripts/fetch_biblesync');

const revision = 'f388207c3ddc8c9cd28265dc3255ec0b79d6fbd9';

function success(stdout = '') {
  return { status: 0, stdout, stderr: '' };
}

beforeEach(() => {
  jest.resetAllMocks();
});

test('reuses an unmodified checkout at the pinned revision', () => {
  fs.existsSync.mockReturnValue(true);
  spawnSync.mockReturnValueOnce(success(revision)).mockReturnValueOnce(success());

  fetchBibleSync();

  expect(spawnSync).toHaveBeenCalledTimes(2);
  expect(fs.renameSync).not.toHaveBeenCalled();
});

test('rejects a checkout at another revision without modifying it', () => {
  fs.existsSync.mockReturnValue(true);
  spawnSync.mockReturnValueOnce(success('different-revision'));

  expect(fetchBibleSync).toThrow('expected ' + revision);
  expect(fs.rmSync).not.toHaveBeenCalled();
  expect(fs.renameSync).not.toHaveBeenCalled();
});

test('rejects a checkout with local changes', () => {
  fs.existsSync.mockReturnValue(true);
  spawnSync.mockReturnValueOnce(success(revision)).mockReturnValueOnce(success('?? custom-file'));

  expect(fetchBibleSync).toThrow('has local changes');
  expect(fs.rmSync).not.toHaveBeenCalled();
});

test('installs a verified checkout and removes only its temporary directory', () => {
  fs.existsSync.mockReturnValue(false);
  fs.mkdtempSync.mockReturnValue('/tmp/example-fetch');
  spawnSync.mockReturnValueOnce(success()).mockReturnValueOnce(success())
    .mockReturnValueOnce(success(revision)).mockReturnValueOnce(success());

  fetchBibleSync();

  expect(fs.renameSync).toHaveBeenCalledWith(
    expect.stringMatching(/example-fetch[/\\]source$/),
    expect.stringMatching(/[/\\]biblesync$/)
  );
  expect(fs.rmSync).toHaveBeenCalledWith('/tmp/example-fetch', { recursive: true, force: true });
});

test('reports clone failures and removes only its temporary directory', () => {
  fs.existsSync.mockReturnValue(false);
  fs.mkdtempSync.mockReturnValue('/tmp/example-fetch');
  spawnSync.mockReturnValueOnce({ status: 1, stderr: 'network unavailable', stdout: '' });

  expect(fetchBibleSync).toThrow('network unavailable');
  expect(fs.renameSync).not.toHaveBeenCalled();
  expect(fs.rmSync).toHaveBeenCalledWith('/tmp/example-fetch', { recursive: true, force: true });
});
