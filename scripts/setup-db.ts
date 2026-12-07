import fs from 'node:fs'
import { Client } from 'pg'

async function main() {
  const passwordFile = process.env.PG_ADMIN_PASS_FILE
  if (!passwordFile) {
    throw new Error('缺少 PG_ADMIN_PASS_FILE：请指向保存 postgres 密码的文件')
  }
  const adminPassword = fs.readFileSync(passwordFile, 'utf8').trim()

  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    throw new Error('缺少 DATABASE_URL：请先配置 .env.local')
  }

  const parsed = new URL(databaseUrl)
  const appUser = decodeURIComponent(parsed.username)
  const appPassword = decodeURIComponent(parsed.password)
  const databaseName = parsed.pathname.replace(/^\//, '')

  if (!appUser || !appPassword || !databaseName) {
    throw new Error('DATABASE_URL 缺少用户名、密码或数据库名')
  }

  const admin = new Client({
    host: '127.0.0.1',
    port: Number(parsed.port || 5432),
    user: 'postgres',
    password: adminPassword,
    database: 'postgres',
  })

  await admin.connect()

  const roleCheck = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appUser])
  if (roleCheck.rowCount === 0) {
    await admin.query(`CREATE ROLE "${appUser}" LOGIN PASSWORD '${appPassword}'`)
    console.log(`已创建数据库角色 ${appUser}`)
  } else {
    await admin.query(`ALTER ROLE "${appUser}" WITH LOGIN PASSWORD '${appPassword}'`)
    console.log(`已更新数据库角色 ${appUser} 的密码`)
  }

  const dbCheck = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName])
  if (dbCheck.rowCount === 0) {
    await admin.query(`CREATE DATABASE "${databaseName}" OWNER "${appUser}"`)
    console.log(`已创建数据库 ${databaseName}`)
  } else {
    console.log(`数据库 ${databaseName} 已存在，跳过创建`)
  }

  await admin.end()
  console.log('数据库初始化完成')
}

main().catch((error) => {
  console.error('数据库初始化失败：', error)
  process.exitCode = 1
})
