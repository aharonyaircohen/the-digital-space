import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const cli = path.join(root, 'ops/codex/fin-email-audit.cjs')
const shippedConfig = path.join(root, 'ops/codex/test-email-domains.txt')
const tmpRoot = process.env.TMPDIR || os.tmpdir()

const PASS_ADDRESSES = ['alpha@example.com', 'beta@example.org', 'gamma@example.net', 'delta@sub.test', 'epsilon@a.b.invalid', 'zeta@EXAMPLE.COM']
const BLOCK_ADDRESS = 'person@corp.example'
const TEAM_ADDRESS = 'team@mail.grokbot.com'

function jobDir() {
  return fs.mkdtempSync(path.join(tmpRoot, 'fin-email-audit-'))
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  return file
}

function run(args, options = {}) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 15000, ...options })
}

function report(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

// Every address-bearing string must be masked: no complete address, and every
// discovered token has a trailing *** local part.
function assertMasked(value, addresses = []) {
  for (const address of addresses) assert.ok(!value.includes(address), `unmasked address leaked: ${address}`)
  for (const match of value.matchAll(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+/gi)) {
    assert.match(match[0].slice(0, match[0].lastIndexOf('@')), /\*{3}$/, `unmasked token in evidence: ${match[0]}`)
  }
}

function audit(job, inputs, config = write(path.join(job, 'config.txt'), fs.readFileSync(shippedConfig)), extra = []) {
  const output = path.join(job, 'evidence', 'fin-email-audit.json')
  const result = run(['--config', config, '--output', output, ...extra, ...inputs])
  return { ...result, output, json: fs.existsSync(output) ? report(output) : null }
}

test('shipped policy is exactly the approved five entries', () => {
  const entries = fs.readFileSync(shippedConfig, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  assert.deepEqual(entries, ['example.com', 'example.org', 'example.net', '*.test', '*.invalid'])
})

test('configured test domains pass, are masked and counted as ignored', () => {
  const job = jobDir()
  const input = write(path.join(job, 'artifacts', 'test-domains.log'), PASS_ADDRESSES.join('\n') + '\n')
  const { status, json } = audit(job, [input])
  assert.equal(status, 0)
  assert.equal(json.passed, true)
  assert.equal(json.scannedFiles, 1)
  assert.equal(json.ignoredTestDomain, PASS_ADDRESSES.length)
  assert.equal(json.blockingNonTestDomain, 0)
  assert.equal(json.unmaskedEmailOccurrences, PASS_ADDRESSES.length)
  assert.equal(json.alreadyMasked, 0)
  assert.equal(json.findings.length, PASS_ADDRESSES.length)
  assert.deepEqual(json.findings.map(finding => finding.maskedAddress), ['al***@example.com', 'be***@example.org', 'ga***@example.net', 'de***@sub.test', 'ep***@a.b.invalid', 'ze***@EXAMPLE.COM'])
  assert.deepEqual(json.errors, [])
  assertMasked(fs.readFileSync(path.join(job, 'evidence', 'fin-email-audit.json'), 'utf8'), PASS_ADDRESSES)
})

test('non-test domains block, including the team test domain', async t => {
  const job = jobDir()
  await t.test('single non-test domain', () => {
    const { status, json } = audit(job, [write(path.join(job, 'one.txt'), BLOCK_ADDRESS)])
    assert.equal(status, 1)
    assert.equal(json.passed, false)
    assert.equal(json.blockingNonTestDomain, 1)
    assert.equal(json.ignoredTestDomain, 0)
    assert.deepEqual(json.findings.map(finding => finding.classification), ['blockingNonTestDomain'])
    assertMasked(JSON.stringify(json), [BLOCK_ADDRESS])
  })
  await t.test('mixed test and non-test domains', () => {
    const { status, json } = audit(job, [write(path.join(job, 'mixed.txt'), `${PASS_ADDRESSES[0]}\n${BLOCK_ADDRESS}\n${PASS_ADDRESSES[3]}\n`)])
    assert.equal(status, 1)
    assert.equal(json.passed, false)
    assert.equal(json.ignoredTestDomain, 2)
    assert.equal(json.blockingNonTestDomain, 1)
    assert.equal(json.unmaskedEmailOccurrences, 3)
  })
  await t.test('mail.grokbot.com is not allowlisted', () => {
    const { status, json } = audit(job, [write(path.join(job, 'team.txt'), TEAM_ADDRESS)])
    assert.equal(status, 1)
    assert.equal(json.passed, false)
    assert.equal(json.blockingNonTestDomain, 1)
    assert.equal(json.findings[0].maskedAddress, 'te***@mail.grokbot.com')
    assertMasked(JSON.stringify(json), [TEAM_ADDRESS])
  })
})

test('numeric package versions are ignored and counted once', async t => {
  const job = jobDir()
  await t.test('digits and dots only', () => {
    const input = write(path.join(job, 'versions.log'), 'eslint@0.18.20\nleft-pad@1.2.3 react@18.2.0\n')
    const { status, json } = audit(job, [input])
    assert.equal(status, 0)
    assert.equal(json.passed, true)
    assert.equal(json.ignoredNonAddress, 3)
    assert.equal(json.ignoredTestDomain, 0)
    assert.equal(json.blockingNonTestDomain, 0)
    assert.equal(json.unmaskedEmailOccurrences, 0)
    assert.deepEqual(json.findings, [])
  })
  await t.test('multiple files and encoded views count once', () => {
    const first = write(path.join(job, 'a.log'), 'eslint@0.18.20\n')
    const second = write(path.join(job, 'b.log'), '\\u0070kg@1.2.3\nalpha@example.com\n')
    const { status, json } = audit(job, [first, second])
    assert.equal(status, 0)
    assert.equal(json.ignoredNonAddress, 2)
    assert.equal(json.ignoredTestDomain, 1)
    assert.equal(json.unmaskedEmailOccurrences, 1)
  })
})

test('bare noreply suffixes are ignored after quotes and non-local delimiters', () => {
  const job = jobDir()
  const lines = [
    '@users.noreply.github.com',
    "'@users.noreply.github.com",
    "''@users.noreply.github.com",
    '"@users.noreply.github.com',
    ':@users.noreply.github.com',
    '<@users.noreply.github.com',
    'prefix @users.noreply.github.com',
    '%40users.noreply.github.com',
  ]
  const input = write(path.join(job, 'noreply.log'), lines.join('\n') + '\n')
  const { status, output, json } = audit(job, [input])
  assert.equal(status, 0)
  assert.equal(json.passed, true)
  assert.equal(json.ignoredNonAddress, lines.length)
  assert.equal(json.ignoredTestDomain, 0)
  assert.equal(json.blockingNonTestDomain, 0)
  assert.equal(json.unmaskedEmailOccurrences, 0)
  assert.deepEqual(json.findings, [])
  assert.ok(!fs.readFileSync(output, 'utf8').includes('users.noreply.github.com'))
})

test('encoded delimiters before bare noreply suffixes are ignored once', () => {
  const job = jobDir()
  const domain = '@users.noreply.github.com'
  const delimiters = ['\\u0022', '\\u0027', '\\u003a', '\\u003c', '\\u0020', '\\u003a\'\'']
  const lines = delimiters.flatMap(delimiter => [delimiter + domain, delimiter + domain.replace('@', '%40')])
  const input = write(path.join(job, 'encoded-bare.log'), lines.join('\n') + '\n')
  const { status, output, json } = audit(job, [input])
  assert.equal(status, 0)
  assert.equal(json.ignoredNonAddress, lines.length)
  assert.equal(json.blockingNonTestDomain, 0)
  assert.equal(json.unmaskedEmailOccurrences, 0)
  assert.deepEqual(json.findings, [])
  assert.ok(!fs.readFileSync(output, 'utf8').includes('users.noreply.github.com'))
})

test('encoded quote delimiters preserve real noreply local parts', () => {
  const job = jobDir()
  const domain = '@users.noreply.github.com'
  const lines = ['person\\u0022' + domain, 'person\\u0027' + domain, '\\u0022person' + domain, '\\u003aperson' + domain]
  const input = write(path.join(job, 'encoded-real.log'), lines.join('\n') + '\n')
  const { status, json } = audit(job, [input])
  assert.equal(status, 1)
  assert.equal(json.ignoredNonAddress, 0)
  assert.equal(json.blockingNonTestDomain, lines.length)
  assertMasked(JSON.stringify(json), lines)
})

test('real local parts at the noreply domain still block', () => {
  const job = jobDir()
  const real = [
    'person@users.noreply.github.com',
    "'person@users.noreply.github.com",
    "person'@users.noreply.github.com",
    "'person'@users.noreply.github.com",
  ]
  const input = write(path.join(job, 'real-noreply.log'), real.join('\n') + '\n')
  const { status, json } = audit(job, [input])
  assert.equal(status, 1)
  assert.equal(json.passed, false)
  assert.equal(json.blockingNonTestDomain, real.length)
  assert.equal(json.ignoredNonAddress, 0)
  assert.equal(json.unmaskedEmailOccurrences, real.length)
  assertMasked(JSON.stringify(json), real)
  const mixed = write(path.join(job, 'mixed-noreply.log'), "'@users.noreply.github.com\nperson@users.noreply.github.com\n")
  const mixedResult = audit(job, [mixed])
  assert.equal(mixedResult.status, 1)
  assert.equal(mixedResult.json.ignoredNonAddress, 1)
  assert.equal(mixedResult.json.blockingNonTestDomain, 1)
})

test('numeric-looking domain prefixes and noreply suffix domains still block', () => {
  const job = jobDir()
  const lines = [
    'pkg@0.18.20.corp.internal',
    'pkg@0.18.20-beta.1',
    'pkg@1.2.3-rc.1',
    'person@sub.users.noreply.github.com',
    "'@users.noreply.github.com.evil.internal",
    "'@users.noreply.github.comx",
  ]
  const input = write(path.join(job, 'not-exceptions.log'), lines.join('\n') + '\n')
  const { status, json } = audit(job, [input])
  assert.equal(status, 1)
  assert.equal(json.ignoredNonAddress, 0)
  assert.equal(json.ignoredTestDomain, 0)
  assert.equal(json.blockingNonTestDomain, lines.length)
})

test('exact rules match only the domain and wildcards respect label boundaries', () => {
  const job = jobDir()
  const lines = [
    'a@example.com', 'b@deep.sub.test', 'c@x.invalid',
    'd@sub.example.com', 'e@notexample.com', 'f@example.com.evil.example',
  ]
  const { status, json } = audit(job, [write(path.join(job, 'boundaries.txt'), lines.join('\n'))])
  assert.equal(status, 1)
  assert.equal(json.ignoredTestDomain, 3)
  assert.equal(json.blockingNonTestDomain, 3)
  assert.deepEqual(json.findings.filter(f => f.classification === 'blockingNonTestDomain').map(f => f.maskedAddress), ['d***@sub.example.com', 'e***@notexample.com', 'f***@example.com.evil.example'])
})

test('already masked addresses are excluded, including short local parts', () => {
  const job = jobDir()
  const input = write(path.join(job, 'masked.log'), 'ab***@example.com a***@example.org x@example.net\n')
  const { status, json } = audit(job, [input])
  assert.equal(status, 0)
  assert.equal(json.alreadyMasked, 2)
  assert.equal(json.unmaskedEmailOccurrences, 1)
  assert.equal(json.ignoredTestDomain, 1)
  assert.equal(json.findings[0].maskedAddress, 'x***@example.net')
})

test('encoded spellings are discovered and masked', () => {
  const job = jobDir()
  const input = write(path.join(job, 'encoded.txt'), '\\u0061\\u0062%40example.com and \\u0063\\u0064%40corp.example\n')
  const { status, json } = audit(job, [input])
  assert.equal(status, 1)
  assert.equal(json.ignoredTestDomain, 1)
  assert.equal(json.blockingNonTestDomain, 1)
  assert.deepEqual(json.findings.map(f => f.maskedAddress), ['ab***@example.com', 'cd***@corp.example'])
})

test('config is required and fails closed', async t => {
  const job = jobDir()
  const input = write(path.join(job, 'input.txt'), PASS_ADDRESSES[0])
  await t.test('missing config', () => {
    const { status, json } = audit(job, [input], path.join(job, 'absent.txt'))
    assert.equal(status, 2)
    assert.equal(json.passed, false)
    assert.equal(json.errors[0].code, 'CONFIG_MISSING')
  })
  await t.test('invalid config entry', () => {
    const { status, json } = audit(job, [input], write(path.join(job, 'bad.txt'), 'example.com\nnot a domain!\n'))
    assert.equal(status, 2)
    assert.equal(json.passed, false)
    assert.equal(json.errors[0].code, 'CONFIG_INVALID')
  })
  await t.test('config is not a regular file', () => {
    fs.mkdirSync(path.join(job, 'config-dir'))
    const { status, json } = audit(job, [input], path.join(job, 'config-dir'))
    assert.equal(status, 2)
    assert.equal(json.errors[0].code, 'CONFIG_UNSUPPORTED')
  })
  await t.test('explicit override works from an arbitrary cwd without installed files', () => {
    const config = write(path.join(job, 'local-policy.txt'), '# local\n*.invalid\n')
    const { status, json } = audit(job, [write(path.join(job, 'invalid-input.txt'), 'epsilon@a.b.invalid')], config)
    assert.equal(status, 0)
    assert.equal(json.passed, true)
    assert.equal(json.ignoredTestDomain, 1)
  })
})

test('directories traverse deterministically, duplicates collapse and the output is excluded', () => {
  const job = jobDir()
  const rootDir = path.join(job, 'delivery')
  const first = write(path.join(rootDir, 'a', 'one.txt'), PASS_ADDRESSES[0])
  write(path.join(rootDir, 'a', 'nested', 'three.txt'), 'qq***@example.org')
  write(path.join(rootDir, 'b', 'two.txt'), BLOCK_ADDRESS)
  const output = write(path.join(rootDir, 'evidence', 'fin-email-audit.json'), `${BLOCK_ADDRESS}\n`)
  const config = write(path.join(job, 'config.txt'), fs.readFileSync(shippedConfig))
  const result = run(['--config', config, '--output', output, rootDir, first])
  assert.equal(result.status, 1)
  const json = report(output)
  assert.equal(json.scannedFiles, 3)
  assert.equal(json.alreadyMasked, 1)
  assert.equal(json.ignoredTestDomain, 1)
  assert.equal(json.blockingNonTestDomain, 1)
  assert.deepEqual(json.findings.map(f => f.path), [first, path.join(rootDir, 'b', 'two.txt')])
})

test('output collisions are refused and inputs stay byte-identical', () => {
  const job = jobDir()
  const config = write(path.join(job, 'config.txt'), fs.readFileSync(shippedConfig))
  const input = write(path.join(job, 'input.txt'), `${BLOCK_ADDRESS}\n`)
  const before = { hash: sha256(input), stat: fs.statSync(input) }
  for (const output of [input, config]) {
    const result = run(['--config', config, '--output', output, input])
    assert.equal(result.status, 2)
    assert.match(result.stderr, /OUTPUT_COLLISION/)
  }
  const alias = path.join(job, 'alias.txt')
  fs.linkSync(input, alias)
  const aliased = run(['--config', config, '--output', alias, input])
  assert.equal(aliased.status, 2)
  assert.match(aliased.stderr, /OUTPUT_COLLISION/)
  assert.equal(sha256(input), before.hash)
  assert.equal(fs.statSync(input).ino, before.stat.ino)
  assert.equal(fs.statSync(input).mtimeMs, before.stat.mtimeMs)
})

test('hardlinked reports cannot overwrite directory artifacts, including on scan errors', () => {
  for (const reportInside of [true, false]) {
    const job = jobDir()
    const config = write(path.join(job, 'config.txt'), fs.readFileSync(shippedConfig))
    const delivery = path.join(job, 'delivery')
    const input = write(path.join(delivery, 'artifact.txt'), `${BLOCK_ADDRESS}\n`)
    const output = path.join(reportInside ? delivery : job, 'report.json')
    fs.linkSync(input, output)
    const before = { hash: sha256(input), stat: fs.statSync(input) }
    for (const addUnsupported of [false, true]) {
      if (addUnsupported) fs.symlinkSync(input, path.join(delivery, '0-unsupported.txt'))
      const result = run(['--config', config, '--output', output, delivery])
      assert.equal(result.status, 2)
      assert.match(result.stderr, /OUTPUT_COLLISION/)
      assert.equal(sha256(input), before.hash)
      assert.equal(sha256(output), before.hash)
      const after = fs.statSync(input)
      for (const key of ['dev', 'ino', 'mode', 'size', 'mtimeMs', 'ctimeMs']) assert.equal(after[key], before.stat[key])
    }
  }
})

test('output symlinks are refused before scanning and never create or change targets', () => {
  for (const targetExists of [true, false]) {
    for (const reportInside of [true, false]) {
      const job = jobDir()
      const config = write(path.join(job, 'config.txt'), fs.readFileSync(shippedConfig))
      const delivery = path.join(job, 'delivery')
      fs.mkdirSync(delivery)
      const target = path.join(delivery, 'artifact.txt')
      if (targetExists) write(target, `${BLOCK_ADDRESS}\n`)
      const output = path.join(reportInside ? delivery : job, 'report.json')
      fs.symlinkSync(target, output)
      const before = targetExists ? { hash: sha256(target), stat: fs.statSync(target) } : null
      const linkBefore = fs.lstatSync(output)
      for (const addUnsupported of [false, true]) {
        if (addUnsupported) fs.symlinkSync(target, path.join(delivery, '0-unsupported.txt'))
        const result = run(['--config', config, '--output', output, delivery])
        assert.equal(result.status, 2)
        assert.match(result.stderr, /OUTPUT_COLLISION/)
        assert.equal(fs.readlinkSync(output), target)
        assert.equal(fs.lstatSync(output).ino, linkBefore.ino)
        assert.equal(fs.existsSync(target), targetExists)
        if (before) {
          assert.equal(sha256(target), before.hash)
          const after = fs.statSync(target)
          for (const key of ['dev', 'ino', 'mode', 'size', 'mtimeMs', 'ctimeMs']) assert.equal(after[key], before.stat[key])
        }
      }
    }
  }
})

test('README policy example is valid and matches the shipped policy', () => {
  const job = jobDir()
  const readme = fs.readFileSync(path.join(root, 'ops/codex/README.md'), 'utf8')
  const example = readme.match(/```\n([\s\S]*?)```/)[1]
  const entries = example.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  const shipped = fs.readFileSync(shippedConfig, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  assert.deepEqual(entries, shipped)
  const config = write(path.join(job, 'readme-policy.txt'), example)
  const { status, json } = audit(job, [write(path.join(job, 'input.txt'), PASS_ADDRESSES.join('\n'))], config)
  assert.equal(status, 0)
  assert.equal(json.ignoredTestDomain, PASS_ADDRESSES.length)
})

test('unsupported, missing, binary and invalid UTF-8 inputs fail closed', async t => {
  const job = jobDir()
  await t.test('missing input', () => {
    const { status, json } = audit(job, [path.join(job, 'absent.txt')])
    assert.equal(status, 2)
    assert.equal(json.passed, false)
    assert.equal(json.errors[0].code, 'INPUT_MISSING')
  })
  await t.test('symlink input is not followed', () => {
    const target = write(path.join(job, 'target.txt'), PASS_ADDRESSES[0])
    const link = path.join(job, 'link.txt')
    fs.symlinkSync(target, link)
    const { status, json } = audit(job, [link])
    assert.equal(status, 2)
    assert.equal(json.errors[0].code, 'INPUT_UNSUPPORTED')
  })
  await t.test('binary input', () => {
    const binary = path.join(job, 'binary.bin')
    fs.writeFileSync(binary, Buffer.from('before\u0000after'))
    const { status, json } = audit(job, [binary])
    assert.equal(status, 2)
    assert.equal(json.errors[0].code, 'INPUT_BINARY')
  })
  await t.test('invalid UTF-8 input', () => {
    const invalid = path.join(job, 'invalid.bin')
    fs.writeFileSync(invalid, Buffer.from([0xff, 0xfe, 0x61]))
    const { status, json } = audit(job, [invalid])
    assert.equal(status, 2)
    assert.equal(json.errors[0].code, 'INPUT_INVALID_UTF8')
  })
})

test('paths in evidence are masked, including filenames on errors', () => {
  const job = jobDir()
  const dir = path.join(job, 'delivery')
  write(path.join(dir, 'note.txt'), PASS_ADDRESSES[0])
  const badName = path.join(dir, 'hidden@corp.example.bin')
  fs.writeFileSync(badName, Buffer.from([0xff]))
  const { status, output } = audit(job, [dir])
  assert.equal(status, 2)
  const raw = fs.readFileSync(output, 'utf8')
  assertMasked(raw, ['hidden@corp.example'])
  const json = JSON.parse(raw)
  assert.equal(json.errors[0].code, 'INPUT_INVALID_UTF8')
  assert.match(json.errors[0].path, /hi\*\*\*@corp\.example/)
})

test('CLI usage errors are fixed and --help is static', () => {
  for (const args of [[], ['--bogus'], ['--config']]) {
    const result = run(args)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /fin-email-audit: error: USAGE/)
  }
  const help = run(['--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /Usage: fin-email-audit/)
  assert.ok(!help.stdout.includes('@'))
})

test('long ordinary tokens stay bounded', () => {
  const job = jobDir()
  const input = write(path.join(job, 'long.txt'), `${'x'.repeat(200000)}\n${'https://ordinary.invalid/'.repeat(5000)}\n${'\\'.repeat(100000)}\n`)
  const started = Date.now()
  const { status, json } = audit(job, [input])
  assert.equal(status, 0)
  assert.equal(json.unmaskedEmailOccurrences, 0)
  assert.ok(Date.now() - started < 15000)
})
