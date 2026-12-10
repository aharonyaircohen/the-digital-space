#!/usr/bin/env node
// Offline contract test for the retained OpenCode ripgrep resolver.
//
// The generator body in fixtures/ripgrep_resolver_snippet.txt is sliced from the exact retained source
// from a-evidence/ripgrep-resolver.txt (the `filepath` generator in @opencode/Ripgrep).
// Effect and filesystem adapters stand in for the real Effect runtime; they do not
// re-implement the lookup order under test. The native-tar ENOSYS boundary is
// injected to simulate phase-a's real sandbox proof: openat2(RESOLVE_BENEATH)
// returned ENOSYS under the unchanged RestrictSUIDSGID sandbox, so `tar -xzf`
// could not create archive directories. No live sandbox, network, service, model
// or installed file is touched here.
//
// Usage: node ripgrep_resolver_contract.mjs <provisioner> <archive> <workdir> [archiveSha] [binarySha]
// The optional digests let the caller supply the deterministic test fixtures;
// omitting them keeps the known production pins (KOD_TEST_REAL_ARCHIVE mode).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';

const [provisioner, archivePath, workRoot, archiveShaArg, binaryShaArg] = process.argv.slice(2);
if (!provisioner || !archivePath || !workRoot) {
  throw Error('usage: ripgrep_resolver_contract.mjs <provisioner> <archive> <workdir> [archiveSha] [binarySha]');
}

const snippetPath = new URL('./fixtures/ripgrep_resolver_snippet.txt', import.meta.url);
// Exact copy of a-evidence/ripgrep-resolver.txt, retained during phase-a.
const source = fs.readFileSync(snippetPath, 'utf8');
assert(crypto.createHash('sha256').update(source).digest('hex') ===
  '79e6e0f02a51b042441d496a68c6fea172895a5f7885816776d3b7f44870fbe3',
  'retained resolver provenance hash');
const start = source.indexOf('let G=yield*D(()=>P("rg"));');
const end = source.indexOf('}))})}));function E', start);
assert(start >= 0 && end > start, 'retained generator boundaries');
const body = source.slice(start, end);
// Immutable known production pins; fixture pins are passed explicitly by the
// Python runner and are never compared against these values.
const PRODUCTION_ARCHIVE_SHA = '1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599';
const PRODUCTION_BINARY_SHA = 'ebeaf56f8a25e102e9419933423738b3a2a613a444fd749d695e15eba53f71f2';
const archive = fs.readFileSync(archivePath);
const archiveSha = archiveShaArg || PRODUCTION_ARCHIVE_SHA;
const binarySha = binaryShaArg || PRODUCTION_BINARY_SHA;
assert(crypto.createHash('sha256').update(archive).digest('hex') === archiveSha,
  'pinned archive digest');
const platforms = {
  'x64-linux': {
    platform: 'x86_64-unknown-linux-musl',
    extension: 'tar.gz',
    sha256: archiveSha,
  },
};

const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;
const resolver = new GeneratorFunction(
  'P', 'D', 'r', 'S', 'CL', 'B', 'e', 'ho', 'Va', 'd', 'l', 'h', 'E', 'T', body);

function assert(condition, message) {
  if (!condition) throw Error(`ASSERT FAILED: ${message}`);
}

function effect(value) {
  const generator = (function* () { return value; })();
  generator.pipe = () => generator;  // the real Effect pipe; no error channel here
  return generator;
}

function scratch(name) {
  const directory = path.join(workRoot, name);
  fs.mkdirSync(directory, { recursive: true, mode: 0o755 });
  return directory;
}

function findOnPath(name, pathDir) {
  // Adapter for the resolver's `P = (G) => k1(G, void 0, B.bin)`. The retained
  // generator only re-checks isFile on the returned path; PATH precedence itself
  // is the contract exercised below.
  if (!pathDir) return undefined;
  const candidate = path.join(pathDir, name);
  try {
    return fs.statSync(candidate).isFile() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function filesystemAdapter() {
  return {
    isFile: (target) => effect((() => {
      try { return fs.statSync(target).isFile(); } catch { return false; }
    })()),
    ensureDir: (target) => effect(fs.mkdirSync(target, { recursive: true })),
    writeWithDirs: (target, bytes) => effect(fs.writeFileSync(target, bytes)),
    copyFile: (source, target) => effect(fs.copyFileSync(source, target)),
    chmod: (target, mode) => effect(fs.chmodSync(target, mode)),
    remove: (target) => effect(fs.rmSync(target, { force: true, recursive: true })),
    makeTempDirectoryScoped: ({ directory, prefix }) =>
      effect(fs.mkdtempSync(path.join(directory, prefix))),
  };
}

function verify(bytes, name, expected) {
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) throw Error(`ripgrep download ${name} failed SHA-256 verification`);
}

function lookup({ cacheDir, pathDir, extraction }) {
  const download = () => effect(
    archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength));
  const extract = function* extractMember() {
    extraction.count += 1;
    throw Error('tar: Cannot mkdir: Function not implemented '
      + '(injected native-tar ENOSYS boundary; simulates phase-a sandbox proof)');
  };
  return resolver(
    (name) => findOnPath(name, pathDir),
    (fn) => effect(fn()),
    filesystemAdapter(),
    null,
    path,
    { bin: cacheDir },
    platforms,
    () => effect(undefined),
    download,
    { execute: null },
    (value) => value,
    (value) => value,
    verify,
    extract,
  ).next().value;
}

function expectRedExtraction(cacheDir) {
  const extraction = { count: 0 };
  let error;
  try {
    lookup({ cacheDir, pathDir: null, extraction });
  } catch (caught) {
    error = caught;
  }
  assert(error && /ENOSYS/.test(error.message), 'missing cache must reach the ENOSYS tar boundary');
  assert(extraction.count === 1, 'fallback extraction must be attempted exactly once');
  console.log('PASS missing-cache-red-enosys');
}

function main() {
  // 1. PATH precedence: a PATH candidate wins over an existing cache binary.
  const pathDir = scratch('path-bin');
  const pathStub = path.join(pathDir, 'rg');
  fs.writeFileSync(pathStub, '#!/bin/sh\necho path-rg\n');
  fs.chmodSync(pathStub, 0o755);
  const precedenceCache = scratch('precedence-cache');
  const cacheStub = path.join(precedenceCache, 'rg');
  fs.writeFileSync(cacheStub, 'cache-rg');
  let extraction = { count: 0 };
  assert(lookup({ cacheDir: precedenceCache, pathDir, extraction }) === pathStub,
    'PATH result must win over cache');
  assert(extraction.count === 0, 'PATH hit must not extract');
  console.log('PASS path-precedence');

  // 2. The retained resolver accepts a regular non-executable cache file
  //    (`isFile` only, no X_OK check). This is the actual contract.
  const nonExecCache = scratch('nonexec-cache');
  const nonExec = path.join(nonExecCache, 'rg');
  fs.writeFileSync(nonExec, 'not executable');
  fs.chmodSync(nonExec, 0o644);
  extraction = { count: 0 };
  assert(lookup({ cacheDir: nonExecCache, pathDir: null, extraction }) === nonExec,
    'regular non-executable cache file must be selected');
  assert((fs.statSync(nonExec).mode & 0o111) === 0, 'fixture must be non-executable');
  assert(extraction.count === 0, 'cache hit must not extract');
  console.log('PASS regular-nonexec-cache');

  // 3. Missing PATH and cache: the retained generator enters extraction, whose
  //    native tar boundary is ENOSYS in phase-a's real sandbox proof.
  expectRedExtraction(scratch('missing-cache'));

  // 4. Provision the cache with the real provisioner, then the same retained
  //    body must select it without extraction and the real binary must search.
  const provisionedCache = scratch('provisioned-cache');
  const backupDir = scratch('provisioned-backups');
  cp.execFileSync('python3', [
    provisioner, '--archive', archivePath,
    '--target', path.join(provisionedCache, 'rg'),
    '--backup-dir', backupDir, '--no-chown',
  ], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  extraction = { count: 0 };
  const provisioned = lookup({ cacheDir: provisionedCache, pathDir: null, extraction });
  assert(provisioned === path.join(provisionedCache, 'rg'),
    'provisioned cache binary must be selected');
  assert(extraction.count === 0, 'provisioned cache must bypass extraction');
  assert(crypto.createHash('sha256').update(fs.readFileSync(provisioned)).digest('hex') === binarySha,
    'provisioned cache binary digest');
  const needle = path.join(workRoot, 'needle.txt');
  fs.writeFileSync(needle, 'KOD113_RESOLVER_CONTRACT\n');
  const output = cp.execFileSync(provisioned, ['--json', 'KOD113_RESOLVER_CONTRACT', needle],
    { encoding: 'utf8' });
  const matches = output.split('\n').filter(Boolean).map(JSON.parse)
    .filter((event) => event.type === 'match');
  assert(matches.length > 0, 'provisioned rg --json must report a match');
  console.log('PASS provisioned-cache-green-json');
}

main();
