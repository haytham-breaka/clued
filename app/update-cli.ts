// `clued update [main|release]` (bin/clued runs this): fetches clued's clone, fast-forwards it to the
// newest release, or to origin's default branch after `clued update main` (never a merge or a
// rebase), and prints what came in. A clone with local changes, local commits or on another branch
// is left as it is. The work is update.ts's cliUpdate.

import { cliUpdate, cloneDir } from './update.ts'

const args = process.argv.slice(2)
const HELP = `clued update: update clued to its newest release from GitHub (fast-forward only) and print what changed.
clued update main: follow every change on main from now on (as /update main in clued).
clued update release: back to releases (the default); a clone ahead of the newest release stays as it is.
A running clued then says "↻ clued was updated": /reload in it to use the new code.`
if (args.some(a => a === '-h' || a === '--help')) {
  console.log(HELP)
  process.exit(0)
}
if (args.length > 1 || (args[0] && args[0] !== 'main' && args[0] !== 'release')) {
  console.error(HELP)
  process.exit(2)
}
process.exitCode = await cliUpdate(cloneDir(process.env), line => console.log(line), args[0] ? { follow: args[0] as 'main' | 'release' } : {})
