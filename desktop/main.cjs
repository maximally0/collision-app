const { app, BrowserWindow, dialog, Menu, protocol, session, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { HOME, ORIGIN, REPOSITORY, isReaderUrl, isRepositoryLink, makeHandler } = require('./protocol.cjs')

const smoke = app.commandLine.hasSwitch('collision-smoke')
const id = 'io.github.maximally0.collision'
let windowRef = null
let externalPrompt = false

app.setName('Collision')
// The AppImage launcher can supply this flag on hosts without user namespaces.
// Refuse that fallback before opening a window or loading any user content.
if (app.commandLine.hasSwitch('no-sandbox')) {
  dialog.showErrorBox('Collision requires the Chromium sandbox',
    'Use a supported desktop package or the web app. The sandbox is unavailable in this environment.')
  app.exit(1)
}
app.enableSandbox()
if (process.platform === 'win32') app.setAppUserModelId(id)
if (smoke) {
  // Never run release checks against an existing library.
  const profile = process.env.COLLISION_SMOKE_PROFILE
  if (!profile || !/^collision-smoke-[a-zA-Z0-9]{6}$/.test(path.basename(profile)) ||
      fs.realpathSync(path.dirname(profile)) !== fs.realpathSync(os.tmpdir()) ||
      fs.lstatSync(profile).isSymbolicLink() || fs.readdirSync(profile).length) {
    throw new Error('Smoke checks require a fresh temporary profile')
  }
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.dock?.hide()
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'collision',
    privileges: {
      standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
      stream: true, allowServiceWorkers: false, bypassCSP: false,
    },
  },
])

function openExternal(raw) {
  if (smoke || externalPrompt || !windowRef || !windowRef.isFocused()) return
  let url
  try { url = new URL(raw) } catch { return }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 4096) return
  const open = () => shell.openExternal(url.href).catch(() => {
    dialog.showErrorBox('Unable to open the link', 'Check your default web browser and try again.')
  })
  if (isRepositoryLink(url.href)) return void open()
  externalPrompt = true
  dialog.showMessageBox(windowRef, {
    type: 'question', buttons: ['Cancel', 'Open in browser'], defaultId: 0, cancelId: 0,
    message: 'Open ' + url.host + ' in your browser?',
    detail: 'Your browser will connect to this address.\n\n' + url.href,
  }).then(({ response }) => { if (response === 1) return open() })
    .finally(() => { externalPrompt = false })
}

function requestImport(local) {
  const contents = windowRef?.webContents
  if (!contents || !isReaderUrl(contents.getURL())) return
  // An explicit menu gesture activates Chromium's native picker. No preload,
  // path IPC, command-line file arguments, or background file reads.
  const openLocal = `(() => {
    const input = document.getElementById('collision-open-local')
    if (document.querySelector('dialog[open], [aria-modal="true"]')) return true
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.multiple ||
        input.webkitdirectory || input.disabled) return false
    input.showPicker()
    return true
  })()`
  const showImporter = `(() => {
    if (!document.querySelector('dialog[open], [aria-modal="true"]')) {
      window.dispatchEvent(new Event('collision:import'))
    }
  })()`
  const fallback = () => {
    if (!contents.isDestroyed() && isReaderUrl(contents.getURL())) {
      void contents.executeJavaScript(showImporter, true).catch(() => {})
    }
  }
  if (local) {
    void contents.executeJavaScript(openLocal, true).then(ok => { if (!ok) fallback() }, fallback)
  } else fallback()
}

function installMenu() {
  const mac = process.platform === 'darwin'
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Open document…', accelerator: 'CmdOrCtrl+O', click: () => requestImport(true) },
      { label: 'Import…', accelerator: 'CmdOrCtrl+Shift+O', click: () => requestImport(false) },
      { type: 'separator' }, { role: mac ? 'close' : 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' },
      ...(!app.isPackaged ? [{ role: 'toggleDevTools' }] : []),
    ] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: 'Documentation', click: () => openExternal(REPOSITORY + '#readme') },
      { label: 'Release notes', click: () => openExternal(REPOSITORY + '/releases') },
      ...(!mac ? [{ role: 'about' }] : []),
    ] },
  ]))
}

function installPermissions() {
  const current = session.defaultSession
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write', 'persistent-storage', 'screen-wake-lock'])
  const trusted = contents => contents && contents === windowRef?.webContents && isReaderUrl(contents.getURL())
  current.setPermissionCheckHandler((contents, permission, origin) =>
    Boolean(trusted(contents) && (origin === ORIGIN || origin === ORIGIN + '/') && allowed.has(permission)))
  current.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!trusted(contents) || !details.isMainFrame || !isReaderUrl(details.requestingUrl)) return callback(false)
    if (permission === 'clipboard-read' && windowRef.isFocused() && !smoke) {
      dialog.showMessageBox(windowRef, {
        type: 'question', buttons: ['Cancel', 'Paste once'], defaultId: 0, cancelId: 0,
        message: 'Allow Collision to paste from your clipboard?',
      }).then(({ response }) => callback(response === 1), () => callback(false))
    } else {
      callback(allowed.has(permission))
    }
  })
  current.on('will-download', (event, item, contents) => {
    if (!trusted(contents) || !item.getURL().startsWith('blob:' + ORIGIN + '/')) event.preventDefault()
  })
}

async function createWindow() {
  if (windowRef) return
  const win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 375, minHeight: 520,
    title: 'Collision', show: false, autoHideMenuBar: true,
    backgroundColor: '#fff8ed',
    webPreferences: {
      sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, contextIsolation: true,
      webviewTag: false, webSecurity: true, allowRunningInsecureContent: false, devTools: !app.isPackaged,
      navigateOnDragDrop: false, spellcheck: false, backgroundThrottling: !smoke,
    },
  })
  windowRef = win
  win.on('closed', () => { windowRef = null })
  const contents = win.webContents
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.on('will-navigate', event => {
    if (!isReaderUrl(event.url)) {
      event.preventDefault()
      openExternal(event.url)
    }
  })
  contents.on('will-redirect', event => event.preventDefault())
  if (!smoke) {
    contents.on('audio-state-changed', ({ audible }) => contents.setBackgroundThrottling(!audible))
    win.once('ready-to-show', () => win.show())
  }
  if (smoke) return require('./native-smoke.cjs').run(win)
  await win.loadURL(HOME)
}

async function start() {
  await app.whenReady()
  const root = app.isPackaged ? path.join(app.getAppPath(), 'web') : path.resolve(__dirname, '../dist')
  if (!fs.existsSync(path.join(root, 'app/index.html'))) throw new Error('Missing web build. Run npm run build at the repository root.')
  protocol.handle('collision', makeHandler(root))
  installPermissions()
  installMenu()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow().catch(reportFailure)
  })
  await createWindow()
}

function reportFailure(error) {
  if (smoke) console.error(error)
  else dialog.showErrorBox('Collision could not start', error.message)
  app.exit(1)
}

if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (windowRef?.isMinimized()) windowRef.restore()
    windowRef?.show()
    windowRef?.focus()
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  start().catch(reportFailure)
}
