import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const output = fileURLToPath(new URL('../../artifacts/desktop/', import.meta.url))

/** Resolve the unpacked native application on the same OS that packaged it. */
export function packagedPaths(folder = output, platform = process.platform, arch = process.arch) {
  const candidates = {
    linux: ['linux-unpacked'],
    win32: [arch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked'],
    darwin: ['mac-' + arch, 'mac'],
  }
  for (const leaf of candidates[platform] ?? []) {
    const root = join(folder, leaf)
    const apple = platform === 'darwin'
    const app = apple ? join(root, 'Collision.app') : root
    const resources = apple ? join(app, 'Contents/Resources') : join(app, 'resources')
    const executable = apple ? join(app, 'Contents/MacOS/Collision')
      : join(app, platform === 'win32' ? 'Collision.exe' : 'collision')
    if (existsSync(executable)) {
      return { executable, resources, archive: join(resources, 'app.asar'), fuseTarget: apple ? app : executable }
    }
  }
  throw new Error('No unpacked Collision executable found in ' + folder + ' for ' + platform + '/' + arch)
}
