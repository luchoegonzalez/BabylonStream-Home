#!/bin/sh
# Ejecutar desde el equipo de desarrollo con sh tools/actualizar.sh
set -eu
cd "$(dirname "$0")/.."
if [ -f tools/local.env ]; then . ./tools/local.env; fi
destino=${1:-${DESTINO:?Indicá DESTINO en tools/local.env}}
tv=${2:-${TV_IP:?Indicá TV_IP en tools/local.env}}
sh tools/empaquetar.sh
echo "Preparando servidor, web y dependencias. Se conservan config.json y data/."
# Reutilizar una única conexión SSH, sin guardar la contraseña.
control=$(mktemp -d /tmp/babylon-ssh-XXXXXXXX)
socket="$control/session"
close_connection() {
  ssh -S "$socket" -O exit "$destino" >/dev/null 2>&1 || true
  rmdir "$control" 2>/dev/null || true
}
trap close_connection EXIT
ssh -MNf -S "$socket" -o ControlPersist=120 "$destino"
stage=$(ssh -S "$socket" "$destino" 'mktemp -d "$HOME/babylon-build-XXXXXXXX"')
case "$stage" in
  /*/babylon-build-????????) ;;
  *) echo "No se pudo preparar la carpeta remota." >&2; exit 1 ;;
esac
case "$stage" in *[!A-Za-z0-9_./-]*) exit 1 ;; esac
(
  cd server
  COPYFILE_DISABLE=1 tar -cf - server.js package.json package-lock.json lib/*.js web/index.html web/assets/*.png test/*.test.js
) | ssh -S "$socket" "$destino" "tar -xf - -C '$stage'"
ssh -S "$socket" "$destino" "cat > '$stage/actualizar.sh'" < tools/actualizar-servidor.sh
ssh -S "$socket" -t "$destino" "cd '$stage' && sh actualizar.sh"
curl --max-time 6 -fsS "http://${destino#*@}:${PORT:-8095}/api/ping"
echo
echo "Instalando el canal. Ingresá la clave de desarrollador del televisor cuando curl la pida."
if [ -z "${TV_USER:-}" ]; then
  printf "Usuario de desarrollo del televisor: "
  read -r TV_USER
fi
reply=$(curl -fsS --digest --user "$TV_USER" -F mysubmit=Install -F archive=@BabylonStream.zip "http://$tv/plugin_install")
if printf '%s' "$reply" | grep -Eiq 'Install Failure|Compile Error|Installation Failed'; then
  echo "El televisor rechazó el paquete. El servidor quedó actualizado." >&2
  exit 1
fi
if ! printf '%s' "$reply" | grep -Eiq 'Install Success|Application Received|Identical to previous version'; then
  echo "No pude confirmar la instalación del canal. Revisá el instalador del televisor." >&2
  exit 1
fi
echo "BabylonStream actualizado. Abrí la web en el navegador y probá el canal."
