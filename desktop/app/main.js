const { app, BrowserWindow, dialog, Menu } = require('electron')
const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const net = require('net')
const http = require('http')
const path = require('path')

let serverProc = null
let pgProc = null
let mainWindow = null

const packaged = app.isPackaged
const resourcesDir = packaged
  ? process.resourcesPath
  : path.join(__dirname, 'resources')
const serverDir = path.join(resourcesDir, 'server')
const pgBinDir = path.join(resourcesDir, 'pg-bin', 'bin')
const pgTemplateDir = path.join(resourcesDir, 'pgdata-template')
// PostgreSQL 在 Windows 下对含中文的路径敏感，数据目录固定放在纯 ASCII 的 Public 目录。
const publicRoot = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'YuanliangStore')
const dataDir = path.join(publicRoot, 'data')
const storageDir = path.join(publicRoot, 'storage')
const logPath = path.join(app.getPath('userData'), 'runtime.log')

const INITIAL_PASSWORD = 'Yuanliang@2026'

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`
  try { fs.appendFileSync(logPath, line) } catch { /* ignore */ }
  console.log(line.trim())
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ host: '127.0.0.1', port })
      const done = (ok) => {
        socket.destroy()
        if (ok) return resolve()
        if (Date.now() > deadline) return reject(new Error(`端口 ${port} 等待超时`))
        setTimeout(attempt, 300)
      }
      socket.setTimeout(1000)
      socket.once('connect', () => done(true))
      socket.once('error', () => done(false))
      socket.once('timeout', () => done(false))
    }
    attempt()
  })
}

function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume()
        if (res.statusCode && res.statusCode < 500) return resolve()
        retry()
      })
      req.setTimeout(2000, () => req.destroy())
      req.on('error', retry)
      function retry() {
        if (Date.now() > deadline) return reject(new Error(`服务响应超时：${url}`))
        setTimeout(attempt, 500)
      }
    }
    attempt()
  })
}

function prepareDatabase() {
  const initialized = fs.existsSync(path.join(dataDir, 'PG_VERSION'))
  if (!initialized) {
    if (!fs.existsSync(pgTemplateDir)) {
      throw new Error(`缺少内置数据库模板：${pgTemplateDir}`)
    }
    log('首次启动：初始化本机数据库...')
    fs.mkdirSync(path.dirname(dataDir), { recursive: true })
    fs.cpSync(pgTemplateDir, dataDir, { recursive: true })
    fs.mkdirSync(storageDir, { recursive: true })
    const notice = [
      '元良门店系统 — 首次启动说明',
      '',
      `初始管理员账号：boss`,
      `初始密码：${INITIAL_PASSWORD}`,
      '首次登录后系统会强制要求修改密码，请尽快修改。',
      '',
      '所有业务数据保存在本机，不会上传到外部服务器。',
      '卸载程序不会自动删除数据目录；如需彻底清除，请手动删除：',
      app.getPath('userData'),
      '',
    ].join('\r\n')
    fs.writeFileSync(path.join(app.getPath('userData'), '首次登录说明.txt'), notice, 'utf8')
  }
  return initialized
}

async function startServices() {
  const pgPort = await freePort()
  const webPort = await freePort()
  log(`分配端口：数据库 ${pgPort}，应用 ${webPort}`)

  const logFd = fs.openSync(logPath, 'a')
  pgProc = spawn(
    path.join(pgBinDir, 'postgres.exe'),
    ['-D', dataDir, '-p', String(pgPort), '-h', '127.0.0.1'],
    { stdio: ['ignore', logFd, logFd], windowsHide: true },
  )
  pgProc.on('error', (err) => log(`数据库进程启动失败：${err.message}`))
  pgProc.on('exit', (code) => log(`数据库进程退出，code=${code}`))

  await waitForPort(pgPort, 30000)
  log('数据库已就绪')

  const serverFile = path.join(serverDir, 'server.js')
  if (!fs.existsSync(serverFile)) {
    throw new Error(`缺少服务端文件：${serverFile}`)
  }

  serverProc = spawn(process.execPath, [serverFile], {
    cwd: serverDir,
    windowsHide: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      HOSTNAME: '127.0.0.1',
      PORT: String(webPort),
      DATABASE_URL: `postgresql://yl_app@127.0.0.1:${pgPort}/yuanliang?schema=public`,
      TRUST_PROXY: '0',
      STORAGE_DIR: storageDir,
    },
  })
  serverProc.on('error', (err) => log(`应用服务启动失败：${err.message}`))
  serverProc.on('exit', (code) => log(`应用服务退出，code=${code}`))

  const url = `http://127.0.0.1:${webPort}`
  await waitForHttp(`${url}/login`, 60000)
  log(`应用服务已就绪：${url}`)
  return url
}

function stopServices() {
  if (serverProc && !serverProc.killed) {
    try { serverProc.kill() } catch { /* ignore */ }
    serverProc = null
  }
  if (fs.existsSync(path.join(pgBinDir, 'pg_ctl.exe'))) {
    try {
      spawnSync(
        path.join(pgBinDir, 'pg_ctl.exe'),
        ['-D', dataDir, '-m', 'fast', 'stop'],
        { windowsHide: true, timeout: 15000 },
      )
    } catch { /* ignore */ }
  }
  if (pgProc && !pgProc.killed) {
    try { pgProc.kill() } catch { /* ignore */ }
    pgProc = null
  }
  log('后台服务已停止')
}

async function bootstrap() {
  try {
    prepareDatabase()
    const url = await startServices()

    mainWindow = new BrowserWindow({
      width: 1360,
      height: 860,
      minWidth: 1024,
      minHeight: 700,
      icon: path.join(__dirname, 'icon.ico'),
      title: '元良门店',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })
    Menu.setApplicationMenu(null)
    mainWindow.loadURL(url)
    mainWindow.on('closed', () => { mainWindow = null })
  } catch (err) {
    log(`启动失败：${err.stack || err.message}`)
    dialog.showErrorBox('元良门店启动失败', err.message || String(err))
    stopServices()
    app.quit()
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  app.whenReady().then(bootstrap)
}

app.on('before-quit', stopServices)
app.on('window-all-closed', () => {
  stopServices()
  app.quit()
})
