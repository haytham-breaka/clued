// `clued update` (bin/clued runs this): fetches clued's clone, fast-forwards it to origin's default
// branch (never a merge or a rebase), and prints what came in. A clone with local changes, local
// commits or on another branch is left as it is. The work is update.ts's cliUpdate.

import { cliUpdate, cloneDir } from './update.ts'

if (process.argv.slice(2).some(a => a === '-h' || a === '--help')) {
  console.log('clued update: pull the newest clued from GitHub (fast-forward only) and print what changed.\nA running clued then says "↻ clued was updated": /reload in it to use the new code.')
  process.exit(0)
}
process.exitCode = await cliUpdate(cloneDir(process.env), line => console.log(line))
