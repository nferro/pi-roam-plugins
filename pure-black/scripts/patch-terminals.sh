#!/bin/sh
# Applies builtin/terminals-pure-black.patch to the terminals plugin of the installed Pi Roam, the one the running Pi
# loads (or the package folder given as the first argument). A Pi Roam update replaces the file: run this again.
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
target=${1:-}
if [ -z "$target" ]; then
	build=$(pi-roam status 2>/dev/null | awk '$1 == "build" { print $2 }')
	[ -n "$build" ] || {
		echo "usage: $0 <pi-roam package folder> (pi-roam status named no build)" >&2
		exit 1
	}
	target="$HOME/.local/share/pi/install/pi-roam/$build/node_modules/@earendil-works/pi-roam"
fi
file=plugins/terminals/terminal-palette.ts
[ -f "$target/$file" ] || {
	echo "no $file in $target" >&2
	exit 1
}
if grep -q "const PURE_BLACK" "$target/$file"; then
	echo "already applied: $target/$file"
	exit 0
fi
patch -p1 -d "$target" <"$here/builtin/terminals-pure-black.patch"
echo "applied to $target/$file; run pi-roam apply (or Apply on the Plugins page) to load it"
