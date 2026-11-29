#!/usr/bin/env bash
# Snapshots the app code the eval imports, so edits to app/ or hooks/ during a run can't change it:
#   hooks/model.ts -> eval/frozen/model.ts, app/inbox.ts -> eval/frozen/inbox.ts,
#   app/guide.ts (the guide main.ts appends, and the note line on a message sent while Claude works) -> eval/frozen/guide.ts,
# each with its import paths adjusted.
# Refuses when a source changed in the last 60 seconds (someone may be mid-edit).
set -euo pipefail
cd "$(dirname "$0")/.."
now=$(date +%s)
# GNU stat, else BSD's (macOS).
mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"; }
for f in hooks/model.ts app/inbox.ts app/guide.ts app/main.ts; do
  age=$(( now - $(mtime "$f") ))
  if [ "$age" -lt 60 ]; then echo "freeze: $f changed ${age}s ago; try again in a minute" >&2; exit 1; fi
done
# main.ts must still build its guide and its busy note from guide.ts, or the snapshot isn't what the app sends.
grep -q "appendSystemPrompt: appGuide(" app/main.ts || { echo "freeze: app/main.ts no longer passes appGuide() as the system prompt; update freeze.sh and run.ts" >&2; exit 1; }
grep -q 'busyNote(busyOn, raised)' app/main.ts || { echo "freeze: app/main.ts no longer adds busyNote() to a message sent while Claude works; update freeze.sh and run.ts" >&2; exit 1; }
# guide.ts may import only the two guides, which the snapshot has next to it.
odd=$(grep -E "^import " app/guide.ts | grep -vE "^import \{ FLAT_GUIDE \} from '../hooks/model.ts'$|^import \{ REPLY_GUIDE \} from './inbox.ts'$" || true)
if [ -n "$odd" ]; then echo "freeze: app/guide.ts imports something the snapshot can't hold:" >&2; echo "$odd" >&2; exit 1; fi
mkdir -p eval/frozen
rm -f eval/frozen/main-app-guide.txt
cp hooks/model.ts eval/frozen/model.ts
cp app/inbox.ts eval/frozen/inbox.ts
cp app/guide.ts eval/frozen/guide.ts
# sed -i with a suffix works with both GNU and BSD sed.
sed -i.orig "s|from '../types'|from '../../types/index.d.ts'|; s|from '../types/index.d.ts'|from '../../types/index.d.ts'|" eval/frozen/model.ts
sed -i.orig "s|from '../hooks/model.ts'|from './model.ts'|; s|from '../types/index.d.ts'|from '../../types/index.d.ts'|; s|from './session.ts'|from '../../app/session.ts'|; s|from './text.ts'|from '../../app/text.ts'|" eval/frozen/inbox.ts
sed -i.orig "s|from '../hooks/model.ts'|from './model.ts'|" eval/frozen/guide.ts
rm -f eval/frozen/model.ts.orig eval/frozen/inbox.ts.orig eval/frozen/guide.ts.orig
node --no-warnings -e "import('./eval/frozen/guide.ts').then(g => console.log('APP_GUIDE', g.appGuide(true).length, 'chars with the diagram skill,', g.appGuide(false).length, 'without;', 'busy note:', g.busyNote(['T1'], { topicId: 'T2' })))"
{
  echo "Frozen $(date -Iseconds). sha256 and mtime of the originals at that moment:"
  for f in hooks/model.ts app/inbox.ts app/guide.ts app/main.ts; do echo "$(sha256sum "$f" | cut -c1-64)  $(date -r "$f" +%H:%M:%S)  $f"; done
  echo "model.ts, inbox.ts and guide.ts here are those files with import paths changed."
} > eval/frozen/SOURCES.txt
cat eval/frozen/SOURCES.txt
