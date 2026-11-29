#!/usr/bin/env bash
# Snapshots the app code the eval imports, so edits to app/ or hooks/ during a run can't change it:
#   hooks/model.ts -> eval/frozen/model.ts, app/inbox.ts -> eval/frozen/inbox.ts (import paths adjusted);
#   app/main.ts's APP_GUIDE block and its "Sent while you were working" note line -> eval/frozen/guide.ts.
# main.ts can't be imported (that starts the TUI), so guide.ts is written from its text; this then checks
# that what guide.ts holds is exactly what main.ts has.
# Refuses when a source changed in the last 60 seconds (someone may be mid-edit).
set -euo pipefail
cd "$(dirname "$0")/.."
now=$(date +%s)
# GNU stat, else BSD's (macOS).
mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"; }
for f in hooks/model.ts app/inbox.ts app/main.ts; do
  age=$(( now - $(mtime "$f") ))
  if [ "$age" -lt 60 ]; then echo "freeze: $f changed ${age}s ago; try again in a minute" >&2; exit 1; fi
done
mkdir -p eval/frozen
cp hooks/model.ts eval/frozen/model.ts
cp app/inbox.ts eval/frozen/inbox.ts
# sed -i with a suffix works with both GNU and BSD sed.
sed -i.orig "s|from '../types'|from '../../types/index.d.ts'|; s|from '../types/index.d.ts'|from '../../types/index.d.ts'|" eval/frozen/model.ts
sed -i.orig "s|from '../hooks/model.ts'|from './model.ts'|; s|from '../types/index.d.ts'|from '../../types/index.d.ts'|; s|from './session.ts'|from '../../app/session.ts'|; s|from './text.ts'|from '../../app/text.ts'|" eval/frozen/inbox.ts
rm -f eval/frozen/model.ts.orig eval/frozen/inbox.ts.orig

# APP_GUIDE: from "const APP_GUIDE = [" to its "].join(' ')", however many lines it has.
awk '/^const APP_GUIDE = \[$/ {on=1} on {print} on && /^\]\.join\(. .\)$/ {exit}' app/main.ts > eval/frozen/main-app-guide.txt
if ! tail -1 eval/frozen/main-app-guide.txt | grep -q "^].join(' ')$"; then
  echo "freeze: no 'const APP_GUIDE = [' ... \"].join(' ')\" block in app/main.ts; update freeze.sh" >&2; exit 1
fi
# guide.ts can rebuild only FLAT_GUIDE, REPLY_GUIDE and plain string lines; anything else needs a hand edit.
odd=$(sed '1d;$d' eval/frozen/main-app-guide.txt | grep -vE "^  (FLAT_GUIDE|REPLY_GUIDE),$" | grep -vE "^  '([^'\\\\]|\\\\.)*',?$" || true)
if [ -n "$odd" ]; then
  echo "freeze: APP_GUIDE in app/main.ts has lines guide.ts can't copy (not FLAT_GUIDE, REPLY_GUIDE or a string):" >&2
  echo "$odd" >&2; exit 1
fi
# The note line for a message sent while Claude works (submit() in main.ts), as a template.
busy=$(grep -E '^ +hidden = `\$\{hidden\}\\nSent while you were working on ' app/main.ts | sed -E 's/^ +hidden = `\$\{hidden\}\\n//; s/`$//')
if [ "$(printf '%s\n' "$busy" | grep -c .)" != 1 ]; then
  echo "freeze: the 'Sent while you were working on' note line in app/main.ts is gone or not one line; update freeze.sh and run.ts" >&2; exit 1
fi
{
  echo "// Written by eval/freeze.sh; don't edit. APP_GUIDE exactly as app/main.ts builds it (main-app-guide.txt), and the"
  echo "// note line submit() adds to a message sent while Claude works. model.ts and inbox.ts here are snapshots of"
  echo "// hooks/model.ts and app/inbox.ts (SOURCES.txt says when); every run imports these, so edits to app/ or hooks/"
  echo "// during a run cannot change what a run sends."
  echo "import { FLAT_GUIDE } from './model.ts'"
  echo "import { REPLY_GUIDE } from './inbox.ts'"
  echo
  sed '1s/^const /export const /' eval/frozen/main-app-guide.txt
  echo
  echo "/** As submit() in app/main.ts: \`busyOn\` the topics of the turns still running, \`raised\` this message's. */"
  echo "export const busyNote = (busyOn: string[], raised: { topicId: string }) =>"
  echo "  \`$busy\`"
} > eval/frozen/guide.ts
# The check: guide.ts holds main.ts's block and note line, byte for byte.
if ! diff <(awk '/^export const APP_GUIDE = \[$/ {on=1} on {print} on && /^\]\.join\(. .\)$/ {exit}' eval/frozen/guide.ts | sed '1s/^export //') eval/frozen/main-app-guide.txt >/dev/null; then
  echo "freeze: eval/frozen/guide.ts's APP_GUIDE differs from app/main.ts's" >&2; exit 1
fi
grep -qF "  \`$busy\`" eval/frozen/guide.ts || { echo "freeze: guide.ts's busy note differs from app/main.ts's" >&2; exit 1; }
node --no-warnings -e "import('./eval/frozen/guide.ts').then(g => console.log('APP_GUIDE', g.APP_GUIDE.length, 'chars;', 'busy note:', g.busyNote(['T1'], { topicId: 'T2' })))"
{
  echo "Frozen $(date -Iseconds). sha256 and mtime of the originals at that moment:"
  for f in hooks/model.ts app/inbox.ts app/main.ts; do echo "$(sha256sum "$f" | cut -c1-64)  $(date -r "$f" +%H:%M:%S)  $f"; done
  echo "model.ts and inbox.ts here are those files with import paths changed; guide.ts holds main.ts's APP_GUIDE (main-app-guide.txt) and its busy note line."
} > eval/frozen/SOURCES.txt
cat eval/frozen/SOURCES.txt
