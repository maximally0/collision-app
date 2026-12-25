// An isolated, hidden, development-only host for the native file menu test.
// Excluded by the packaging allowlist. No preload or renderer API injection.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const profile = process.env.COLLISION_MENU_PROFILE
if (!profile || !/^collision-menu-[a-zA-Z0-9]{6}$/.test(path.basename(profile)) ||
    fs.realpathSync(path.dirname(profile)) !== fs.realpathSync(os.tmpdir()) ||
    fs.lstatSync(profile).isSymbolicLink() || fs.readdirSync(profile).length) {
  throw new Error('Missing disposable menu test profile')
}
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
app.commandLine.appendSwitch('mute-audio')
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => {
    done({ cancel: true })
  })
  // Hold exports inside the same disposable profile, never the user's Downloads.
  session.defaultSession.on('will-download', (event, item) => {
    const extension = path.extname(item.getFilename()).toLowerCase()
    if (!['.wav', '.txt'].includes(extension)) return event.preventDefault()
    item.setSavePath(path.join(profile, 'export' + extension))
  })
})
BrowserWindow.prototype.show = function () {}
require('../main.cjs')
