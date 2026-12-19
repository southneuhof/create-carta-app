import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  bootstrapLocalEnvironment,
  createApp,
  installDependencies,
  parseArgs,
  successMessage,
} from '../bin/create-carta-app.mjs'

test('parses an application directory and optional remote', () => {
  assert.deepEqual(parseArgs(['my-app', '--remote', 'git@github.com:acme/my-app.git']), {
    directory: 'my-app',
    remote: 'git@github.com:acme/my-app.git',
  })
  assert.deepEqual(parseArgs(['my-app', '--remote=https://github.com/acme/my-app.git']), {
    directory: 'my-app',
    remote: 'https://github.com/acme/my-app.git',
  })
})

test('rejects missing or duplicate arguments', () => {
  assert.throws(() => parseArgs([]), /directory is required/)
  assert.throws(() => parseArgs(['one', 'two']), /Only one application directory/)
  assert.throws(() => parseArgs(['one', '--remote']), /requires a URL/)
})

test('installs pnpm globally when missing before running pnpm install', () => {
  const calls = []
  let firstInstall = true
  installDependencies('/tmp/test-app', (command, args, cwd) => {
    calls.push([command, args, cwd])
    if (command === 'pnpm' && firstInstall) {
      firstInstall = false
      throw Object.assign(new Error('pnpm not found'), { code: 'ENOENT' })
    }
  })

  assert.deepEqual(calls, [
    ['pnpm', ['install', '--frozen-lockfile'], '/tmp/test-app'],
    ['npm', ['install', '--global', 'pnpm'], '/tmp/test-app'],
    ['pnpm', ['install', '--frozen-lockfile'], '/tmp/test-app'],
  ])
})

test('bootstraps local env, migrations, and starter admin seed in order', () => {
  const calls = []
  bootstrapLocalEnvironment('/tmp/test-app', (command, args, cwd) => {
    calls.push([command, args, cwd])
  })

  assert.deepEqual(calls, [
    ['pnpm', ['setup:local'], '/tmp/test-app'],
    ['pnpm', ['--filter', '@southneuhof/api', 'db:migrate'], '/tmp/test-app'],
    ['pnpm', ['--filter', '@southneuhof/api', 'db:seed'], '/tmp/test-app'],
  ])
})

test('prints ready-to-run pnpm dev and remote-specific next steps', () => {
  const withRemote = successMessage('/Users/gamer/projects/test-carta', 'git@github.com:acme/test-carta.git')
  assert.match(withRemote, /cd '\/Users\/gamer\/projects\/test-carta'/)
  assert.match(withRemote, /pnpm dev/)
  assert.doesNotMatch(withRemote, /pnpm setup:local/)
  assert.doesNotMatch(withRemote, /Start PostgreSQL/)
  assert.match(withRemote, /\.local\/db\//)
  assert.match(withRemote, /\.local\/storage\//)
  assert.match(withRemote, /git push -u origin main/)
  assert.doesNotMatch(withRemote, /private-repo-url/)

  const withoutRemote = successMessage('/Users/gamer/projects/test-carta')
  assert.match(withoutRemote, /git remote add origin <private-repo-url>/)
})

test('extracts archive into a clean single-commit git repository with optional origin remote', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'create-carta-app-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const source = join(root, 'carta-main')
  mkdirSync(join(source, 'apps/api'), { recursive: true })
  writeFileSync(join(source, 'README.md'), '# Carta\n')
  writeFileSync(join(source, 'apps/api/index.ts'), 'export const ok = true\n')

  const archive = join(root, 'fixture.tar.gz')
  execFileSync('tar', ['-czf', archive, '-C', root, 'carta-main'])

  const commit = '0123456789abcdef0123456789abcdef01234567'
  let requestedUrl = ''
  const pnpmCalls = []
  const target = await createApp({
    directory: 'my-app',
    remote: 'git@github.com:acme/my-app.git',
    cwd: root,
    resolveCommit: () => commit,
    fetchArchive: async (url, destination) => {
      requestedUrl = url
      copyFileSync(archive, destination)
    },
    runCommand: (command, args, cwd) => {
      if (command === 'pnpm') {
        pnpmCalls.push([args, cwd])
        return
      }
      execFileSync(command, args, { cwd, stdio: 'pipe' })
    },
  })

  assert.equal(requestedUrl, `https://github.com/southneuhof/carta/archive/${commit}.tar.gz`)
  assert.deepEqual(JSON.parse(readFileSync(join(target, '.carta.json'), 'utf8')), {
    repository: 'https://github.com/southneuhof/carta.git',
    branch: 'main',
    commit,
  })
  assert.equal(readFileSync(join(target, 'README.md'), 'utf8'), '# Carta\n')
  assert.equal(execFileSync('git', ['branch', '--show-current'], { cwd: target, encoding: 'utf8' }).trim(), 'main')
  assert.equal(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: target, encoding: 'utf8' }).trim(), '1')
  assert.equal(execFileSync('git', ['status', '--short'], { cwd: target, encoding: 'utf8' }).trim(), '')
  assert.equal(
    execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: target, encoding: 'utf8' }).trim(),
    'git@github.com:acme/my-app.git',
  )
  assert.deepEqual(pnpmCalls, [
    [['install', '--frozen-lockfile'], target],
    [['setup:local'], target],
    [['--filter', '@southneuhof/api', 'db:migrate'], target],
    [['--filter', '@southneuhof/api', 'db:seed'], target],
  ])
})
