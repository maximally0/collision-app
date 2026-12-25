const path = require('node:path')
const fs = require('node:fs')
const pkg = require('./package.json')
const root = require('../package.json')
if (pkg.version !== root.version) throw new Error('Desktop and web release versions must match')

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'io.github.maximally0.collision',
  productName: 'Collision',
  electronVersion: pkg.devDependencies.electron,
  asar: true,
  npmRebuild: false,
  toolsets: { appimage: '1.0.3' },
  directories: {
    buildResources: path.join(__dirname, '../.cache/delivery/icons'),
    output: '../artifacts/desktop',
  },
  // There are no privileged renderer APIs or native Node runtime dependencies.
  // Include only the compiled static release, scripts required by main, and licenses.
  files: [
    'main.cjs', 'protocol.cjs', 'native-smoke.cjs', 'package.json',
    { from: '../dist', to: 'web', filter: ['**/*', '!**/*.map'] },
  ],
  extraResources: [{ from: '../LICENSE', to: 'LICENSE.collision.txt' }],
  beforePack: async ({ arch, electronPlatformName }) => {
    if (electronPlatformName === 'linux' && arch !== require('electron-builder').Arch.x64) {
      throw new Error('The current Linux release is x64 only')
    }
    for (const asset of [
      'app/index.html', 'speech/phonemes/espeak-ng.wasm', 'ingest/ocr/eng.traineddata.gz',
      'ort/ort-wasm-simd-threaded.wasm.json', 'ort/ort-wasm-simd-threaded.asyncify.wasm.json',
      'ingest/asr/manifest.json', 'narration/preview-af_msa.flac',
    ]) {
      const file = path.join(__dirname, '../dist', asset)
      if (!fs.statSync(file, { throwIfNoEntry: false })?.size) throw new Error('Run npm run build first. Missing ' + asset)
    }
  },
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: process.platform !== 'linux',
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },
  win: {
    icon: 'icon.ico',
    signExecutable: Boolean(process.env.WIN_CSC_LINK),
    target: ['nsis', 'msi'],
    artifactName: 'Collision-${version}-windows-${arch}.${ext}',
  },
  nsis: {
    oneClick: false, perMachine: false, allowElevation: false,
    allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false,
    createDesktopShortcut: true, createStartMenuShortcut: true,
    runAfterFinish: false, differentialPackage: false, packElevateHelper: false,
  },
  msi: {
    oneClick: false, perMachine: false, runAfterFinish: false,
    createDesktopShortcut: true, createStartMenuShortcut: true,
  },
  // Default LZX high can take many minutes on the packaged model weights.
  // Keep the CAB embedded and use WiX's standard MSZIP compression instead.
  msiProjectCreated: async project => {
    const xml = await fs.promises.readFile(project, 'utf8')
    await fs.promises.writeFile(project, xml.replace('CompressionLevel="high"', 'CompressionLevel="mszip"'))
  },
  mac: {
    icon: 'icon.icns',
    target: 'dmg',
    category: 'public.app-category.books',
    artifactName: 'Collision-${version}-macos-${arch}.${ext}',
    // Ad hoc is required for Apple Silicon and conveys no developer identity.
    ...(process.env.CSC_LINK
      ? { hardenedRuntime: true, notarize: Boolean(process.env.APPLE_ID || process.env.APPLE_API_KEY) }
      : { identity: '-', hardenedRuntime: false, notarize: false }),
  },
  dmg: { format: 'UDZO', sign: false },
  linux: {
    icon: 'icon.png',
    target: ['deb', 'rpm', 'AppImage'],
    category: 'Education',
    synopsis: 'Offline reading, listening and focus',
    executableName: 'collision',
    executableArgs: [],
    // Keep download names consistent across Debian's amd64 and RPM's x86_64.
    artifactName: 'Collision-${version}-linux-x64.${ext}',
  },
  publish: null,
}
