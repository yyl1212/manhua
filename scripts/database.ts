import { startPostgres } from './postgres'
async function main() {
  const { pg } = await startPostgres('.local', 55437, 'manhua')
  console.log('本地 PostgreSQL 就绪，监听 127.0.0.1:55437')
  async function stop() {
    await pg.stop()
    process.exit(0)
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}
main().catch((error) => {
  console.error(error)
  process.exit(1)
})
