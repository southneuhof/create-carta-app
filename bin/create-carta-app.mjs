#!/usr/bin/env node

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CARTA_ARCHIVE_URL = 'https://github.com/southneuhof/carta/archive/refs/heads/main.tar.gz'
const HELP = `Usage: create-carta-app <directory> [--remote <url>]

Create a Carta application with local environment setup and all Carta skills.
`

export function parseArgs(args) {
  let directory
  let remote

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--remote') {
      remote = args[++index]
      if (!remote) throw new Error('--remote requires a URL.')
      continue
    }
    if (arg.startsWith('--remote=')) {
      remote = arg.slice('--remote='.length)
      if (!remote) throw new Error('--remote requires a URL.')
      continue
    }
    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    if (directory) throw new Error('Only one application directory is allowed.')
    directory = arg
  }

  if (!directory) throw new Error('An application directory is required.')
  return { directory, remote }
}

function run(command, args, cwd) {
  if (process.platform === 'win32' && ['npm', 'pnpm'].includes(command)) {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command, ...args], {
      cwd,
      stdio: 'inherit',
    })
    return
  }

  execFileSync(command, args, { cwd, stdio: 'inherit' })
}

function readGitConfig(key, cwd) {
  try {
    return execFileSync('git', ['config', key], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function commandAvailable(command) {
  try {
    execFileSync('where.exe', [command], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export async function downloadArchive(url, destination) {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`Failed to download Carta template (${response.status} ${response.statusText}).`)
  writeFileSync(destination, Buffer.from(await response.arrayBuffer()))
}

export function initializeRepository(target, remote, runCommand = run) {
  runCommand('git', ['init', '-b', 'main'], target)
  runCommand('git', ['add', '-A'], target)

  const commitArgs = []
  if (!readGitConfig('user.name', target)) commitArgs.push('-c', 'user.name=Carta')
  if (!readGitConfig('user.email', target)) commitArgs.push('-c', 'user.email=carta@local')
  commitArgs.push('commit', '-m', 'Initial commit from Carta')

  runCommand('git', commitArgs, target)
  if (remote) runCommand('git', ['remote', 'add', 'origin', remote], target)
}

export function installDependencies(target, runCommand = run) {
  const args = ['install', '--frozen-lockfile']

  if (process.platform === 'win32' && !commandAvailable('pnpm')) {
    console.log('\npnpm was not found. Installing it with npm...\n')
    runCommand('npm', ['install', '--global', 'pnpm'], target)
    runCommand('pnpm', args, target)
    return
  }

  try {
    runCommand('pnpm', args, target)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error

    console.log('\npnpm was not found. Installing it with npm...\n')
    runCommand('npm', ['install', '--global', 'pnpm'], target)
    runCommand('pnpm', args, target)
  }
}

export function bootstrapLocalEnvironment(target, runCommand = run) {
  runCommand('pnpm', ['setup:local'], target)
  runCommand('pnpm', ['--filter', '@southneuhof/api', 'db:migrate'], target)
  runCommand('pnpm', ['--filter', '@southneuhof/api', 'db:seed'], target)
}

function shellQuote(value) {
  return process.platform === 'win32' ? `"${value.replaceAll('"', '\\"')}"` : `'${value.replaceAll("'", "'\\''")}'`
}

export function successMessage(target, remote) {
  const lines = [
    `✔ Created Carta app in ${target}`,
    '',
    'Next steps:',
    '',
    `  cd ${shellQuote(target)}`,
    '  pnpm dev',
    '',
    'Open http://localhost:5181 and sign in with admin@example.com / demo-password',
    '(stored in apps/api/.env).',
    '',
    'Local setup uses embedded PostgreSQL (PGlite) under .local/db/ and local file',
    'storage under .local/storage/. Switch DATABASE_URL and S3_ENDPOINT before',
    'deploying to production.',
    '',
  ]

  if (remote) {
    lines.push('Your project remote is ready.', '', '  git push -u origin main')
  } else {
    lines.push(
      'No project remote was configured. Add one before you push:',
      '',
      '  git remote add origin <private-repo-url>',
      '  git push -u origin main',
    )
  }

  return `\n${lines.join('\n')}\n`
}

export async function createApp({
  directory,
  remote,
  archiveUrl = CARTA_ARCHIVE_URL,
  cwd = process.cwd(),
  fetchArchive = downloadArchive,
  runCommand = run,
}) {
  const target = resolve(cwd, directory)
  if (existsSync(target)) throw new Error(`Target already exists: ${target}`)

  const scratch = mkdtempSync(join(tmpdir(), 'create-carta-app-'))
  const archivePath = join(scratch, 'carta.tar.gz')
  try {
    await fetchArchive(archiveUrl, archivePath)
    mkdirSync(target, { recursive: true })
    runCommand('tar', ['-xzf', archivePath, '--strip-components=1', '-C', target], cwd)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }

  initializeRepository(target, remote, runCommand)
  installDependencies(target, runCommand)
  bootstrapLocalEnvironment(target, runCommand)

  return target
}

export async function main(args = process.argv.slice(2)) {
  let target
  try {
    const options = parseArgs(args)
    if (options.help) {
      console.log(HELP)
      return 0
    }

    target = resolve(process.cwd(), options.directory)
    await createApp(options)
    console.log(successMessage(target, options.remote))
    return 0
  } catch (error) {
    console.error(`\n✖ Could not create Carta app.\n\n${error instanceof Error ? error.message : error}`)
    if (target) console.error(`\nThe target may be incomplete. Inspect it before retrying:\n  ${target}`)
    return 1
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main()
}
