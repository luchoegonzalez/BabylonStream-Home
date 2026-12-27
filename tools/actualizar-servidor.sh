#!/bin/sh
# Se ejecuta en Debian, desde una carpeta temporal junto a la instalación.
set -eu
stage=$(pwd)
live="$HOME/babylonstream"
[ -f "$live/server.js" ] && [ -d "$live/node_modules" ] && [ "$stage" != "$live" ] || {
  echo "No encontré una instalación previa. Revisá la carpeta del servicio." >&2
  exit 1
}
case "$stage" in "$HOME"/babylon-build-????????) ;; *) exit 1 ;; esac
umask 077
echo "Verificando la actualización antes de detener el servicio..."
node -e 'console.log(process.version, process.arch); if (+process.versions.node.split(".")[0] < 18) process.exit(1)'
command -v ffmpeg >/dev/null
command -v ffprobe >/dev/null
# Evitar compilaciones, binarios opcionales y procesos de instalación.
NODE_OPTIONS=--max-old-space-size=192 npm ci --ignore-scripts --omit=dev --omit=optional --no-audit --no-fund --maxsockets=3
for file in server.js lib/*.js; do node --check "$file"; done
node --max-old-space-size=128 test/compat.test.js
node --max-old-space-size=128 test/access.test.js
node --max-old-space-size=128 test/episodes.test.js
node --max-old-space-size=128 test/playback.test.js
node --max-old-space-size=128 test/sources.test.js
port=$(cd "$live" && node -p 'require("./lib/config").port')
for f in lib web server.js package.json package-lock.json node_modules; do
  [ -e "$live/$f" ] && [ -e "$stage/$f" ] || { echo "Falta $f. Se conserva la instalación actual."; exit 1; }
done
sudo -v
backup=$(mktemp -d "$HOME/babylon-respaldo-XXXXXXXX")
echo "Respaldo de código y dependencias en $backup"
files='lib web server.js package.json package-lock.json node_modules'
restore() {
  trap - EXIT HUP INT TERM
  echo "No se completó la actualización. Restaurando la versión anterior..." >&2
  sudo systemctl stop babylonstream || true
  for f in $files; do
    if [ -e "$backup/$f" ]; then
      if [ -e "$live/$f" ]; then mv "$live/$f" "$stage/$f"; fi
      mv "$backup/$f" "$live/$f"
    fi
  done
  sudo systemctl start babylonstream
  exit 1
}
sudo systemctl stop babylonstream
trap restore EXIT HUP INT TERM
for f in $files; do
  if [ -e "$live/$f" ]; then mv "$live/$f" "$backup/"; fi
  mv "$stage/$f" "$live/"
done
sudo systemctl start babylonstream
for i in $(seq 1 30); do
  if curl -fs --max-time 2 "http://127.0.0.1:$port/api/ping" | grep -q BabylonStream &&
     curl -fsS --max-time 2 "http://127.0.0.1:$port/assets/icon.png" -o /dev/null; then
    trap - EXIT HUP INT TERM
    echo "Servidor y web actualizados."
    cd "$HOME"
    rm -f "$stage"/test/*.test.js "$stage/actualizar.sh"
    rmdir "$stage/test" "$stage" 2>/dev/null || true
    exit 0
  fi
  sleep 1
done
exit 1
