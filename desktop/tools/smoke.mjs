import { spawn } from 'node:child_process'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { packagedPaths } from './packaged-paths.mjs'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const expected = require('../package.json').version
const dev = process.argv.includes('--dev')
const supplied = process.argv.find(value => value.startsWith('--executable='))?.slice(13)
const binary = dev ? require('electron') : supplied || packagedPaths().executable
if (!binary || !existsSync(binary)) throw new Error('No native executable found. Build a package first.')
const profile = await mkdtemp(join(tmpdir(), 'collision-smoke-'))
try {
  const child = spawn(binary, [...(dev ? [desktop] : []), '--collision-smoke'], {
    cwd: desktop,
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, COLLISION_SMOKE_PROFILE: profile },
    timeout: 85_000,
  })
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  const report = JSON.parse(await readFile(join(profile, 'native-smoke.json'), 'utf8').catch(() => '{}'))
  console.log(JSON.stringify(report, null, 2))
  if (code !== 0 || !report.ok || report.packaged === dev || report.version !== expected ||
      report.platform !== process.platform || report.arch !== process.arch) {
    throw new Error('Native smoke failed for ' + binary + ', exit code ' + code)
  }
} finally {
  // Only remove the profile returned by this invocation's mkdtemp call.
  await rm(profile, { force: true, recursive: true, maxRetries: 5, retryDelay: 200 })
}
