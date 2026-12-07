const { app, BrowserWindow } = require('electron')
const url = new URL(process.env.GONGFENG_FIXTURE_URL)
if (process.env.ORCA_BACKGROUND_LAUNCH !== '1' || url.hostname !== '127.0.0.1') {
  throw new Error('Expected a hidden local fixture')
}
app.setPath('userData', process.env.GONGFENG_FIXTURE_PROFILE)
app
  .whenReady()
  .then(() => {
    const window = new BrowserWindow({
      show: false,
      width: 1365,
      height: 900,
      useContentSize: true,
      webPreferences: { backgroundThrottling: false }
    })
    return window.loadURL(url.href)
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
