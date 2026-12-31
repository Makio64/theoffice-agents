#!/bin/sh
# Builds, packs (Zstd-19 max), generates app.icns, signs, and verifies The Office Ultra 2D desktop app
# (ultra-host host-ext + in-process office-core + real pixel-art console deck + dirty-rect Canvas 2D).
# Never modifies ../ultra-app or ~/Applications/The Office.app.
set -eu

here=$(CDPATH= cd "$(dirname "$0")" && pwd)
root=$(CDPATH= cd "$here/../.." && pwd)
ultra_root="${ULTRA_APP_ROOT:-$root/../ultra-app}"
ultra_cli="$ultra_root/target/release/ultra"
target_dir="$root/dist/ultra-target"
out_dir="$root/dist/ultra"
icon_png="$root/plugin/assets/icon.png"

if [ ! -x "$ultra_cli" ]; then
  echo "Missing ultra CLI at $ultra_cli (set ULTRA_APP_ROOT or build ../ultra-app)" >&2
  exit 1
fi

mkdir -p "$out_dir"

build_icns() {
  icns_out="$1"
  iconset="$out_dir/.tmp-app.iconset"
  rm -rf "$iconset"
  mkdir -p "$iconset"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$icon_png" --out "$iconset/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z "$sz2" "$sz2" "$icon_png" --out "$iconset/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$iconset" -o "$icns_out"
  rm -rf "$iconset"
}

case "${1:-desktop}" in
  desktop|all)
    cargo build --release --manifest-path "$here/office-desktop/Cargo.toml" --target-dir "$target_dir"
    node "$here/office-desktop/pack-assets.mjs"
    "$ultra_cli" pack "$out_dir/desktop-stage" --config "$here/office-desktop/ultra.toml" --mode max --level 19 -o "$out_dir/office-desktop.upak" --json
    app="$out_dir/The Office Ultra.app"
    rm -rf "$app"
    mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
    cp "$target_dir/release/office-desktop" "$app/Contents/MacOS/office-desktop"
    cp "$out_dir/office-desktop.upak" "$app/Contents/Resources/app.upak"
    cp "$root/native/history-reader/ZSTD-LICENSE.txt" "$app/Contents/Resources/"
    if [ -f "$icon_png" ] && command -v iconutil >/dev/null 2>&1; then
      build_icns "$app/Contents/Resources/app.icns"
      icon_plist='<key>CFBundleIconFile</key><string>app</string>'
    else
      icon_plist=''
    fi
    printf 'APPL????' > "$app/Contents/PkgInfo"
    cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>office-desktop</string>
  <key>CFBundleIdentifier</key><string>io.makio.theoffice.desktop</string>
  <key>CFBundleName</key><string>The Office Ultra</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>2.0.0</string>
  <key>CFBundleVersion</key><string>20000</string>
  ${icon_plist}
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
    codesign --force --sign - "$app"
    "$ultra_cli" verify-bundle "$app" --json
    ;;
  *)
    echo "Usage: integrations/ultra/build.sh [desktop]" >&2
    exit 2
    ;;
esac
