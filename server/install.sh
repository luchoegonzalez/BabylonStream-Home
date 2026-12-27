#!/bin/sh
# Instalador de BabylonStream para Debian 12 (sirve para 32 y 64 bits).
# Uso: cd ~/babylonstream && sh install.sh
set -e

SRC="$(cd "$(dirname "$0")" && pwd)"
DIR="$HOME/babylonstream"
USER_NAME="$(id -un)"

# Si se ejecuta desde otra carpeta (por ejemplo la de Samba), se copia a ~/babylonstream.
if [ "$SRC" != "$DIR" ]; then
  echo "==> Copiando archivos a $DIR"
  mkdir -p "$DIR/lib"
  for f in package.json package-lock.json server.js install.sh babylonstream.service; do
    [ -f "$SRC/$f" ] && cp "$SRC/$f" "$DIR/"
  done
  cp "$SRC"/lib/*.js "$DIR/lib/"
  if [ -f "$SRC/web/index.html" ]; then
    mkdir -p "$DIR/web/assets"
    cp "$SRC"/web/assets/*.png "$DIR/web/assets/"
    cp "$SRC/web/index.html" "$DIR/web/"
  fi
  # Por si vienen con fin de línea de Windows.
  sed -i 's/\r$//' "$DIR"/*.sh "$DIR"/*.service "$DIR"/*.json "$DIR"/*.js "$DIR"/lib/*.js
fi

if [ ! -f "$DIR/config.json" ]; then
  if [ -f "$SRC/config.json" ]; then
    cp "$SRC/config.json" "$DIR/config.json"
  else
    cp "$SRC/config.example.json" "$DIR/config.json"
  fi
fi

echo "==> Instalando Node.js, npm y ffmpeg (pide la contraseña de sudo)"
sudo apt-get update
sudo apt-get install -y nodejs npm ffmpeg curl

echo "==> Versiones:"
node --version
ffmpeg -version | head -n 1

echo "==> Instalando dependencias de Node"
cd "$DIR"
NODE_OPTIONS=--max-old-space-size=192 npm ci --ignore-scripts --omit=dev --omit=optional --no-audit --no-fund --maxsockets=3

echo "==> Creando el servicio (arranca solo al prender la notebook)"
sed -e "s#__USER__#$USER_NAME#g" -e "s#__DIR__#$DIR#g" "$DIR/babylonstream.service" | sudo tee /etc/systemd/system/babylonstream.service > /dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now babylonstream
sudo systemctl restart babylonstream

PORT="$(grep -o '"port"[^0-9]*[0-9]*' "$DIR/config.json" | grep -o '[0-9]*$' || echo 8095)"

# Si hay firewall ufw activo: abrir el puerto solo para la red local, y los de torrents.
if command -v ufw > /dev/null && sudo ufw status | grep -q "Status: active"; then
  NET="$(ip -o -f inet addr show scope global | awk '{print $4; exit}')"
  NET="$(echo "$NET" | awk -F'[./]' '{print $1"."$2"."$3".0/24"}')"
  echo "==> Abriendo el puerto ${PORT:-8095} en el firewall para $NET"
  sudo ufw allow from "$NET" to any port "${PORT:-8095}" proto tcp comment 'BabylonStream'
  sudo ufw allow 6881:6889/tcp comment 'BabylonStream torrents'
fi
echo
echo "==> Esperando que arranque el servicio..."
OK=0
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT:-8095}/api/ping" > /dev/null 2>&1; then OK=1; break; fi
  sleep 1
done
if [ "$OK" = 1 ]; then
  echo "==> BabylonStream funcionando."
else
  echo "==> El servicio no respondió todavía. Mirá los logs con: journalctl -u babylonstream -n 50"
fi
echo "IP(s) de esta notebook (la que va en el televisor):"
hostname -I
echo "Puerto: ${PORT:-8095}"
