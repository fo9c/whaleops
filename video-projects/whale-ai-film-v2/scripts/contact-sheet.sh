#!/usr/bin/env bash
# Usage: scripts/contact-sheet.sh <dir-with-pngs> <out-dir>
# Tiles the PNG stills in groups of four (2×2, half resolution) for quick review.
set -euo pipefail
src="$1"; out="$2"
mkdir -p "$out"
files=("$src"/frame-*.png)
for ((k=0; k<${#files[@]}; k+=4)); do
  group=("${files[@]:k:4}")
  args=(); for x in "${group[@]}"; do args+=(-i "$x"); done
  n=${#group[@]}
  while [ "$n" -lt 4 ]; do args+=(-f lavfi -i color=c=white:s=1920x1080); n=$((n+1)); done
  ffmpeg -v error -y "${args[@]}" -filter_complex "[0]scale=960:540[a];[1]scale=960:540[b];[2]scale=960:540[c];[3]scale=960:540[d];[a][b]hstack[t];[c][d]hstack[u];[t][u]vstack" -frames:v 1 "$out/sheet-$(printf %02d $((k/4))).jpg"
done
ls "$out"
