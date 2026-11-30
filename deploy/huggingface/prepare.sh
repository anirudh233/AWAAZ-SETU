#!/bin/sh
# Copies the app into a Hugging Face Space folder, with the Space's Dockerfile and README.
#   sh deploy/huggingface/prepare.sh ../awaaz-setu-space
# Run from the repository root. The target is a clone of your Space repository.
set -e
TARGET="$1"
if [ -z "$TARGET" ] || [ ! -d "$TARGET/.git" ]; then
  echo "Usage: sh deploy/huggingface/prepare.sh <path to your cloned Space>"; exit 1
fi
HERE="$(dirname "$0")"
cp package.json server.js agent.js agent-lines.js call-lines.js geo.js "$TARGET/"
rm -rf "$TARGET/gazetteer" "$TARGET/public" "$TARGET/stt"
cp -r gazetteer public stt "$TARGET/"
cp "$HERE/Dockerfile" "$HERE/start.sh" "$TARGET/"
cp "$HERE/SPACE_README.md" "$TARGET/README.md"
echo "Space files ready in $TARGET. Next: cd $TARGET && git add -A && git commit -m 'Deploy Awaaz Setu' && git push"
