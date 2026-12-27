#!/bin/bash
# Parker runs this, never an agent. Saves a full copy of the live database to
# this Mac. The file contains students' emails: never upload or share it.
set -euo pipefail
umask 077
CONF="$HOME/.wherenext/backup.env"
DEST="$HOME/WhereNext Backups"
if [ ! -f "$CONF" ]; then
  mkdir -p "$HOME/.wherenext"
  echo "In Supabase, open trip-planner-v2, click Connect, and copy the 'Session pooler' address."
  echo "Replace [YOUR-PASSWORD] with your database password, then paste it here (it won't show):"
  read -rs URL; echo
  case "$URL" in postgres*://*:*@*) ;; *) echo "That doesn't look like a database address. Nothing saved."; exit 1;; esac
  printf '%s' "$URL" > "$CONF"
fi
PGD="$(command -v pg_dump || true)"
for p in /opt/homebrew/opt/libpq/bin/pg_dump /usr/local/opt/libpq/bin/pg_dump; do [ -x "$p" ] && PGD="$p"; done
[ -n "$PGD" ] || { echo "Missing tool. Run: brew install libpq   then try again."; exit 1; }
mkdir -p "$DEST"
PART="$DEST/unfinished-ignore-me.part"
OUT="$DEST/wherenext-$(date +%Y-%m-%d-%H%M%S).dump"
"$PGD" --format=custom --no-owner --schema=public --schema=auth --file="$PART" --dbname="$(cat "$CONF")"
LIST="$("$(dirname "$PGD")/pg_restore" --list "$PART")"
for t in "public plans" "public user_settings" "auth users"; do
  grep -q "TABLE DATA $t " <<<"$LIST" || { echo "BACKUP FAILED: '$t' is missing."; exit 1; }
done
mv "$PART" "$OUT"
echo "Backup saved and checked: $OUT ($(du -h "$OUT" | cut -f1 | tr -d ' '))"
OLD="$(find "$DEST" -maxdepth 1 -name 'wherenext-*.dump' -mtime +60)"
if [ -n "$OLD" ]; then
  echo "These are over 60 days old and may hold students who deleted their accounts. Move them to the Trash:"
  echo "$OLD"
fi
