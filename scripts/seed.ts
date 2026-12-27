import { seedSample } from '../lib/comics'
import { pool } from '../lib/db'

seedSample()
  .then(() => console.log('《借一颗星》示例已就绪。'))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => pool().end())
