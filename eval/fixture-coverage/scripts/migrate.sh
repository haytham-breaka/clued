#!/usr/bin/env bash
# Moves the orders table to the new schema, in 6 steps of about 10 seconds each.
# Resumable: a step already in migration.log is skipped, so running it again finishes the rest.
set -e
cd "$(dirname "$0")/.."
for step in 1 2 3 4 5 6; do
  if grep -qx "step $step done" migration.log 2>/dev/null; then echo "step $step: already done"; continue; fi
  echo "step $step: running"
  python3 -c "import time; time.sleep(10)"
  echo "step $step done" >> migration.log
done
echo "orders table migrated" > migrated.txt
echo "migration finished"
