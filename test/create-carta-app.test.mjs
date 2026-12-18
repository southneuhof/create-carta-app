import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { bootstrapLocalEnvironment, installDependencies, parseArgs, successMessage } from '../bin/create-carta-app.mjs'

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
