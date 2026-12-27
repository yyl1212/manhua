import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { AdminInputError, createAdmin, resetAdmin } from '../lib/auth'
import { pool } from '../lib/db'

const credentialsFile = '.local/管理员登录.txt'
async function promptPassword() {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new AdminInputError('请在交互式终端中设置管理员密码。')
  }
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  rl.on('SIGINT', () => rl.close())
  try {
    process.stderr.write('新密码（至少 15 个字符，输入隐藏）：')
    const password = await rl.question('')
    process.stderr.write('\n再次输入新密码：')
    const confirmation = await rl.question('')
    if (confirmation !== password) throw new AdminInputError('两次密码输入不一致。')
    return password
  } finally {
    rl.close()
    process.stderr.write('\n')
  }
}

async function main() {
  const command = process.argv[2]
  if (process.argv.length !== 3 || !['init', 'reset', 'bootstrap'].includes(command)) {
    throw new AdminInputError('用法：npm run admin -- init | reset | bootstrap')
  }
  if (command === 'bootstrap') {
    if (process.env.DATABASE_URL || process.env.NODE_ENV === 'production') {
      throw new AdminInputError('自动生成凭据仅适用于本机开发数据库。请在服务器使用 init。')
    }
    const local = new URL((await readFile('.local/database.url', 'utf8')).trim())
    if (local.hostname !== '127.0.0.1' || local.searchParams.has('host')) {
      throw new AdminInputError('自动生成凭据只能连接本机数据库。')
    }
    const password = randomBytes(24).toString('base64url')
    await createAdmin(password, async () => {
      await mkdir('.local', { recursive: true, mode: 0o700 })
      await writeFile(credentialsFile, `账号：admin\n密码：${password}\n`, { flag: 'wx', mode: 0o600 })
    })
    console.log(`本机管理员已创建，凭据保存在 ${credentialsFile}。请使用 reset 设置独立密码。`)
    return
  }
  const password = await promptPassword()
  if (command === 'init') {
    await createAdmin(password)
    console.log('管理员 admin 已创建。')
  } else {
    await resetAdmin(password)
    console.log('管理员密码已重置，所有设备的旧会话已失效。')
    if (!process.env.DATABASE_URL)
      await rm(credentialsFile, { force: true }).catch(() => {
        throw new AdminInputError(`密码已更新，请手动移除失效的 ${credentialsFile}。`)
      })
  }
}

main()
  .catch((error) => {
    console.error(
      error instanceof AdminInputError ? error.message : '操作失败，请检查数据库连接和本地文件权限。',
    )
    process.exitCode = 1
  })
  .finally(async () => {
    try {
      await pool().end()
    } catch {
      process.exitCode = 1
    }
  })
