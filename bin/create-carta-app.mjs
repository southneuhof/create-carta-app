#!/usr/bin/env node

import { existsSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CARTA_REPOSITORY = 'https://github.com/southneuhof/carta.git'
const HELP = `Usage: create-carta-app <directory> [--remote <url>]

Create a Carta application with full Carta history, local environment setup, and all Carta skills.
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

function commandAvailable(command) {
  try {
    execFileSync('where.exe', [command], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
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

export function createApp({ directory, remote, cwd = process.cwd(), runCommand = run }) {
  const target = resolve(cwd, directory)
  if (existsSync(target)) throw new Error(`Target already exists: ${target}`)

  runCommand('git', ['clone', '--branch', 'main', '--origin', 'carta', CARTA_REPOSITORY, target], cwd)
  if (remote) runCommand('git', ['remote', 'add', 'origin', remote], target)

  installDependencies(target, runCommand)
  bootstrapLocalEnvironment(target, runCommand)

  return target
}

export function main(args = process.argv.slice(2)) {
  let target
  try {
    const options = parseArgs(args)
    if (options.help) {
      console.log(HELP)
      return 0
    }

    target = resolve(process.cwd(), options.directory)
    createApp(options)
    console.log(successMessage(target, options.remote))
    return 0
  } catch (error) {
    console.error(`\n✖ Could not create Carta app.\n\n${error instanceof Error ? error.message : error}`)
    if (target) console.error(`\nThe target may be incomplete. Inspect it before retrying:\n  ${target}`)
    return 1
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main()
}
