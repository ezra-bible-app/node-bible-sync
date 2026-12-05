/* This file is part of node-bible-sync.

   Copyright (C) 2026 Tobias Klein <contact@tklein.info>

   node-bible-sync is free software: you can redistribute it and/or modify
   it under the terms of the GNU General Public License as published by
   the Free Software Foundation, either version 2 of the License, or
   (at your option) any later version.

   node-bible-sync is distributed in the hope that it will be useful,
   but WITHOUT ANY WARRANTY; without even the implied warranty of
   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
   See the GNU General Public License for more details.

   You should have received a copy of the GNU General Public License
   along with node-bible-sync. See the file COPYING.
   If not, see <http://www.gnu.org/licenses/>. */

jest.mock('fs');
jest.mock('../scripts/fetch_biblesync');

const fs = require('fs');
const realFs = jest.requireActual('fs');
const path = require('path');
const { fetchBibleSync } = require('../scripts/fetch_biblesync');

const sourcePath = path.join(__dirname, '..', 'biblesync', 'src', 'biblesync.cc');
const headerPath = path.join(__dirname, '..', 'biblesync', 'include', 'biblesync.hh');
const output = path.join('generated', 'biblesync.cc');
let originalArgv;
let upstreamSource;
let upstreamHeader;

beforeAll(() => {
  upstreamSource = realFs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');
  upstreamHeader = realFs.readFileSync(headerPath, 'utf8').replace(/\r\n/g, '\n');
});

beforeEach(() => {
  jest.resetAllMocks();
  originalArgv = process.argv;
  process.argv = ['node', 'prepare_biblesync.js', output];
});

afterEach(() => {
  process.argv = originalArgv;
});

function prepare(source, header) {
  fs.readFileSync.mockImplementation(file => {
    if (file === sourcePath) return source;
    if (file === headerPath) return header;
    throw new Error(`Unexpected input: ${file}`);
  });
  jest.isolateModules(() => require('../scripts/prepare_biblesync'));
  return fs.writeFileSync.mock.calls;
}

test('prepares identical output for LF and CRLF checkouts without changing upstream files', () => {
  const lfOutput = prepare(upstreamSource, upstreamHeader);
  expect(fetchBibleSync).toHaveBeenCalledTimes(1);
  expect(lfOutput.map(([file]) => file)).toEqual([
    output,
    path.join(path.dirname(output), 'biblesync.hh')
  ]);
  expect(lfOutput[0][1]).toContain('if (::bind(server_fd, (struct sockaddr*)&server,');
  expect(lfOutput[0][1]).toContain('ReceiveInternal(false)');
  expect(lfOutput[0][1]).toContain('if (!maintenance)\n        return TRUE;');
  expect(lfOutput[0][1]).toContain('packets < 64');
  expect(lfOutput[1][1]).toContain('bool winsock_initialized = false;');
  expect(lfOutput[1][1]).toContain('static int ReceivePackets(void *myself);');

  fs.writeFileSync.mockClear();
  const crlfOutput = prepare(
    upstreamSource.replace(/\n/g, '\r\n'),
    upstreamHeader.replace(/\n/g, '\r\n')
  );
  expect(crlfOutput).toEqual(lfOutput);
});

test.each([
  ['source', upstream => upstream.replace('int BibleSync::ReceiveInternal()', 'int BibleSync::changed()')],
  ['header', upstream => upstream.replace('    int ReceiveInternal();', '    int changed();')]
])('rejects unexpected receive %s before writing generated files', (part, mutate) => {
  const source = part === 'source' ? mutate(upstreamSource) : upstreamSource;
  const header = part === 'header' ? mutate(upstreamHeader) : upstreamHeader;
  expect(() => prepare(source, header)).toThrow('Unexpected BibleSync 2.2.0');
  expect(fs.writeFileSync).not.toHaveBeenCalled();
});

test('still rejects unexpected upstream source', () => {
  const alteredSource = upstreamSource.replace('server_fd = client_fd = -1;', 'server_fd = -1;');
  expect(() => prepare(alteredSource, upstreamHeader)).toThrow('Unexpected BibleSync 2.2.0 source');
  expect(fs.writeFileSync).not.toHaveBeenCalled();
});
