#!/bin/sh
# A stable bundle and Launch Services give Notification Center an app identity.
set -eu
if [ "$(uname -s)" != Darwin ]; then
  echo 'The Office menu bar requires macOS and the Xcode Command Line Tools.' >&2
  exit 1
fi
usage() {
  echo 'Usage: integrations/macos/run.sh [--check|--build|--menu-only|--install-login [--enable-notifications]|--remove-login]' >&2
  exit 2
}
case "${1:-}" in
  ''|--check|--build|--menu-only|--remove-login) [ "$#" -le 1 ] || usage ;;
  --install-login) [ "$#" -eq 1 ] || { [ "$#" -eq 2 ] && [ "$2" = --enable-notifications ]; } || usage ;;
  *) usage ;;
esac
here=$(CDPATH= cd "$(dirname "$0")" && pwd)
if [ "${1:-}" = --remove-login ]; then
  exec node "$here/login.mjs" remove
fi
# Preserve a stable Homebrew link across upgrades instead of embedding its Cellar version.
node_path=$(command -v node)
case "$node_path" in /*) ;; *) node_path=$(node -p 'process.execPath') ;; esac
"$node_path" -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error("Node.js 24 or later is required."); process.exit(1) }'
build="$here/../../dist/theoffice-tray"
plugin="$(cd "$here/../.." && pwd)/plugin"
dashboard="$plugin/scripts/dashboard.mjs"
if [ "${1:-}" = --check ] || [ "${1:-}" = --install-login ]; then
  parent=${TMPDIR:-/tmp}
  if [ "$1" = --install-login ]; then
    parent="$HOME/Applications"
    mkdir -p "$parent"
  fi
  build=$(mktemp -d "$parent/.theoffice.XXXXXXXX")
  trap 'if [ -e "$build/previous.app" ]; then echo "Previous app retained in $build" >&2; else rm -rf "$build"; fi' EXIT
  dashboard=scripts/dashboard.mjs
  resources="$build/The Office.app/Contents/Resources"
  mkdir -p "$resources/scripts" "$resources/lib"
  cp "$here/../../plugin.json" "$resources/"
  cp "$plugin/scripts/dashboard.mjs" "$resources/scripts/"
  if [ -f "$plugin/scripts/office.mjs" ]; then
    cp "$plugin/scripts/office.mjs" "$resources/scripts/"
  fi
  cp "$plugin/lib/"*.mjs "$resources/lib/"
  helpers="$build/The Office.app/Contents/Helpers"
  mkdir -p "$helpers"
  xcrun clang -Os -Wall -Wextra -Werror "$here/OfficeWait.c" -o "$helpers/OfficeWait"
  codesign --force --sign - "$helpers/OfficeWait"
  "$node_path" --input-type=module -e '
    import { pathToFileURL } from "node:url"
    const [, resources, packager, dashboard] = process.argv
    const { copyNativeBinaries } = await import(pathToFileURL(packager))
    copyNativeBinaries(resources)
    await import(pathToFileURL(dashboard))
  ' "$resources" "$here/../../scripts/package-plugin.mjs" "$resources/$dashboard"
  for bin in office-history office-mcp office-daemon; do
    if [ -f "$resources/bin/$bin" ] && [ ! -L "$resources/bin/$bin" ]; then
      codesign --force --sign - "$resources/bin/$bin"
    fi
  done
fi
bundle="$build/The Office.app"
app="$bundle/Contents"
exe="$app/MacOS/Office"
if [ -f "$app/Info.plist" ]; then
  old_node=$(plutil -extract OfficeNode raw "$app/Info.plist" 2>/dev/null || true)
  old_dashboard=$(plutil -extract OfficeDashboard raw "$app/Info.plist" 2>/dev/null || true)
fi
for source in "$here/Office.m" "$here/OfficeCore.c" "$here/OfficeCore.h" "$here/OfficeRaster.c" "$here/OfficeRaster.h" "$here/OfficeJSC.m" "$here/OfficeJSC.h" "$here/OfficeCGView.m" "$here/OfficeCGView.h" "$here/engine-entry.js" "$here/Info.plist" "$here/run.sh"; do
  if [ ! -x "$exe" ] || [ "$source" -nt "$exe" ] || [ "${old_node:-}" != "$node_path" ] || [ "${old_dashboard:-}" != "$dashboard" ]; then
    mkdir -p "$app/MacOS" "$app/Resources"
    cp "$here/Info.plist" "$app/Info.plist"
    plutil -insert OfficeNode -string "$node_path" "$app/Info.plist"
    plutil -insert OfficeDashboard -string "$dashboard" "$app/Info.plist"
    if [ "$dashboard" = scripts/dashboard.mjs ]; then plutil -insert OfficeLoginInstallation -bool YES "$app/Info.plist"; fi
    esbuild_bin="${ESBUILD:-}"
    if [ -z "$esbuild_bin" ]; then
      for cand in "$HOME"/Library/pnpm/global/5/.pnpm/@esbuild+darwin-arm64@*/node_modules/@esbuild/darwin-arm64/bin/esbuild; do
        if [ -x "$cand" ]; then esbuild_bin="$cand"; fi
      done
    fi
    if [ -z "$esbuild_bin" ]; then
      cand=$(command -v esbuild || true)
      if [ -n "$cand" ] && [ -x "$cand" ] && file "$cand" 2>/dev/null | grep -q "Mach-O"; then esbuild_bin="$cand"; fi
    fi
    if [ -n "$esbuild_bin" ] && [ -f "$here/engine-entry.js" ]; then
      "$esbuild_bin" "$here/engine-entry.js" --bundle --format=iife --target=safari16 --minify \
        --outfile="$app/Resources/office-engine.js" >/dev/null
    fi
    if [ -f "$here/../../test/fixtures/facts-sample.json" ]; then
      cp "$here/../../test/fixtures/facts-sample.json" "$app/Resources/sample-facts.json"
    fi
    xcrun clang -Os -fobjc-arc -Wall -Wextra -Werror -Wl,-dead_strip \
      -framework AppKit -framework Foundation -framework CoreGraphics -framework CoreText -framework QuartzCore \
      "$here/Office.m" "$here/OfficeCore.c" "$here/OfficeRaster.c" "$here/OfficeJSC.m" "$here/OfficeCGView.m" -o "$exe"
    strip -x "$exe"
    codesign --force --sign - "$bundle"
    break
  fi
done
if [ "${1:-}" = --install-login ]; then
  codesign --verify --strict "$bundle"
  "$node_path" "$here/login.mjs" install "$bundle" "${2:-}"
  exit 0
fi
if [ "${1:-}" = --check ]; then
  plutil -lint "$app/Info.plist"
  codesign --verify --strict "$bundle"
  xcrun clang -Os -fobjc-arc -Wall -Wextra -Werror -framework Foundation \
    "$here/OfficeCore.c" "$here/OfficeRaster.c" "$here/OfficeCoreTests.m" -o "$build/check-core"
  "$build/check-core"
  xcrun swiftc -parse-as-library "$here/Attention.swift" "$here/MenuCharacter.swift" "$here/AttentionTests.swift" -o "$build/check"
  "$build/check"
  "$node_path" "$here/WaitTests.mjs" "$build"
  "$node_path" "$here/LoginTests.mjs" "$build"
  exit 0
fi
if [ "${1:-}" = --build ]; then
  codesign --verify --strict "$bundle"
  exit 0
fi
if [ "${1:-}" = --menu-only ]; then
  open -g "$bundle" --args --menu-only
else
  open "$bundle"
fi
