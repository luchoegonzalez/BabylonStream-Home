# Configuración de BabylonStream

## Debian

En una instalación nueva, ejecutá `sh server/install.sh` desde la raíz del proyecto con tu usuario habitual. El script instala dependencias con sudo, copia el servidor, activa systemd y prueba la API. Con UFW activo agrega reglas para el puerto HTTP de la red local y los puertos de torrents. Revisá las reglas si tenés varias interfaces o una subred distinta de /24.

La instalación usa el directorio `~/babylonstream`, el servicio `babylonstream` y la caché `/var/tmp/babylonstream`. El canal también conserva la dirección guardada en el registro.

```sh
systemctl status babylonstream
journalctl -u babylonstream -n 50
curl http://localhost:8095/api/ping
```

## Ajustes del servidor

Copiá [config.example.json](../server/config.example.json) como `config.json` en la carpeta del servidor si aún no existe. El archivo sólo necesita los valores que quieras cambiar. Reiniciá el servidor después de editarlo. Podés seleccionar otro archivo mediante `BABYLONSTREAM_CONFIG`.

| Clave | Uso |
| --- | --- |
| `port` | Puerto HTTP. El valor inicial es 8095. |
| `preferredAudioLangs` y `subtitleLangs` | Idiomas en orden de preferencia. Por ejemplo, `["spa", "eng"]`. |
| Lista externa | Cuenta pública. También se cambia desde Ajustes o el menú del televisor. |
| `autoNext` | Usá `false` para desactivar el siguiente episodio en ambos clientes. Por defecto está activo. |
| `prebufferMB` y `maxConnections` | Máximo de precarga directa y límite de conexiones. Si la descarga supera en un 50 % la velocidad necesaria, se apunta a 15 segundos de video dentro del máximo configurado. |
| `maxSizeGB` | Umbral para priorizar fuentes más livianas. |
| `streamAddons` | Lista de proveedores compatibles. Usá proveedores de confianza. |
| `dataDir` y `cacheDir` | Directorios distintos para datos persistentes y archivos temporales. |

Para activar el proveedor alternativo de subtítulos, guardá tu clave personal en `~/.babylonstream-subdl` bajo el usuario que ejecuta el servicio, con permisos de lectura exclusivos. Mantenela fuera de Git. El proveedor principal funciona por separado.

## Actualizar desde la terminal

Con el servicio ya instalado, ejecutá `sh tools/actualizar.sh usuario@IP_DEL_SERVIDOR IP_DEL_TV`. El script prepara las dependencias y prueba el motor en una carpeta temporal antes de detener el servicio. Si esa prueba falla, la versión actual sigue funcionando. Al actualizar, mueve el código y las dependencias anteriores a `~/babylon-respaldo-…` y conserva `config.json` y `data/` en su lugar. Si el nuevo servidor no responde al control local, intenta restaurar la instalación anterior. El último paso sube el ZIP al televisor. Un fallo al subir el canal deja la web actualizada. Para evitar repetir las direcciones podés definir `DESTINO` y `TV_IP` en `tools/local.env`. No guardes contraseñas en ese archivo.

En PowerShell, `tools/copiar-a-notebook.ps1 -Destino usuario@IP_DEL_SERVIDOR` copia los archivos. Después ejecutá `cd ~/babylonstream && sh install.sh` en Debian. Para subir el canal usá `tools/instalar-en-tv.ps1 -TvIp IP_DEL_TV`.

## Vincular dispositivos

Es opcional. Actualizá primero el servidor y los dos clientes. En la terminal de la notebook, con el usuario del servicio, ejecutá:

```sh
cd ~/babylonstream
node lib/access.js pair
```

Desde ese momento el servidor pide vinculación. Abrí el canal o recargá la web e ingresá el código de ocho dígitos. Generá otro para el segundo dispositivo. Cada código sirve una sola vez, dura cinco minutos y admite cinco intentos. Generar otro anula el anterior.

Las sesiones duran 90 días. Se mantienen hasta 16 dispositivos. En el servidor, `data/devices.json` contiene verificadores de sesión. El móvil recibe una cookie y el televisor conserva su sesión en el registro. Si configuraste un directorio de datos distinto, usá la misma configuración al ejecutar los comandos.

- `node lib/access.js revoke` cierra todas las sesiones y mantiene la vinculación obligatoria para nuevos pedidos.
- `node lib/access.js disable` vuelve a abrir el acceso en la red local y descarta las vinculaciones.

La portada, los íconos y `/api/ping` siguen accesibles. Los videos, listas, subtítulos y demás operaciones piden autorización al activar la vinculación. La conexión local usa HTTP sin cifrado. No compartas códigos ni enlaces de reproducción.

## Siguiente episodio

El avance respeta el orden de temporadas y omite especiales. Se detiene ante episodios faltantes, futuros o sin fuentes. Durante la cuenta regresiva se consulta la disponibilidad del capítulo siguiente. La descarga del video espera hasta que termine la cuenta. Si el navegador pide una interacción, tocá **Reproducir**. Para cambiar el comportamiento global, configurá `"autoNext": false` y reiniciá el servicio.

## Privacidad

La lista y el historial se comparten entre los dispositivos de la misma instalación. Para respaldarlos, copiá `dataDir`. La caché temporal se puede regenerar. El servidor consulta el catálogo, proveedores de fuentes, trackers y servicios de subtítulos. BitTorrent es una red entre pares. La lista externa sólo se consulta si configurás una cuenta pública.

No publiques archivos de configuración local, registros ni datos de reproducción. La portada opcional externa funciona como acceso a la dirección de casa. El video se reproduce desde la red privada.

## Si algo falla

- **Sin conexión.** Probá `/api/ping` desde el dispositivo, revisá la IP y comprobá el firewall.
- **Pausas frecuentes.** Pulsá Arriba en el televisor durante la reproducción HLS o mirá el estado sobre el video en el teléfono. La descarga indica los bytes recibidos por segundo y Video muestra el promedio que requiere el archivo. Si aparece «Esperando una pieza», puede faltar justo la parte que necesitás aunque la descarga sea rápida.
- **Preparación por debajo de 1×.** El servidor produce menos de un segundo de video por segundo real. Si la reserva de segundos listos se agota, probá una fuente H.264 de 720p con audio estéreo. Convertir sólo el audio demanda menos trabajo que convertir todo el video. Si hay poco margen, el servidor puede esperar hasta 18 segundos extra al arrancar para acumular más video en disco.
- **Subtítulos desfasados.** Elegí una pista para la misma edición. Las versiones con introducciones distintas también pueden cambiar el punto de reanudación.
- **Ícono anterior en móvil.** Abrí la web actualizada en el navegador y volvé a agregar el acceso a Inicio.
