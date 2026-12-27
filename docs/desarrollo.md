# Desarrollo

| Ruta | Responsabilidad |
| --- | --- |
| [tv](../tv) | Canal SceneGraph, manifiesto e imágenes del televisor |
| [server/server.js](../server/server.js) | API local, reproducción, solicitudes HTTP por rango y subtítulos |
| [server/lib](../server/lib) | Catálogo, motor de torrents, análisis, HLS y persistencia |
| [server/web](../server/web) | Cliente móvil sin compilación ni dependencias de interfaz |
| [server/test](../server/test) | Pruebas con el ejecutor integrado de Node |
| [gateway](../gateway) | Acceso web opcional que reutiliza los mismos archivos estáticos |
| [tools](../tools) | Empaquetado y actualización |
| [docs/brand](brand) | Portada del proyecto |

## Verificar cambios

Desde la raíz del proyecto, con Node, npm, zip y unzip disponibles, ejecutá lo siguiente.

```sh
npm ci --prefix server
npm test --prefix server
npx --package brighterscript bsc --rootDir tv --createPackage false --copyToStaging false
sh tools/empaquetar.sh
```

Usá una carpeta de caché independiente si levantás una segunda instancia. La inicialización limpia sus directorios temporales.

Antes de distribuir un cambio, probá en el navegador y en un televisor físico. Verificá la navegación con el control, un nombre de episodio largo, la selección de subtítulos, un salto fuera del tramo preparado y la reanudación en el otro dispositivo. Subí `build_version` en [el manifiesto](../tv/manifest) al generar una versión nueva.

### Pruebas de reproducción y navegación

- En la primera fila del televisor, subí y recorré las cinco pestañas. Comprobá que el póster no se mueva y que Abajo vuelva al mismo lugar. Repetí desde los resultados de Buscar y desde Mi lista. El menú tiene su propio nodo de foco en SceneGraph.
- En ambos clientes, avanzá de episodio y volvé a Inicio. Verificá que haya una sola tarjeta de la serie. Quitala y reiniciá el servidor. La tarjeta debe seguir oculta y la posición debe estar disponible al abrir ese capítulo desde la ficha.
- En HLS, compará el tiempo de la barra con un salto confirmado y con uno cancelado. Con el mismo archivo probá reproducción directa si es compatible, conversión a estéreo y, en navegadores compatibles con HEVC, HLS con MP4 fragmentado.
- Durante la carga, `/api/status?hash=…` informa `rate` a partir de las muestras de [progreso de FFmpeg](https://ffmpeg.org/ffmpeg.html#Main-options), `readyUntil` con el final de los segmentos publicados y `waitingForPiece` si un lector lleva al menos dos segundos esperando datos que faltan. Probá también dejar correr el video durante más de `idleMinutes` después de terminar la conversión.

## Convenciones

- Las solicitudes de red del televisor se ejecutan en `ApiTask`. El hilo de renderizado queda libre para la interfaz.
- El servidor mantiene una conversión a la vez. Evitá dependencias nativas para conservar compatibilidad con equipos de 32 bits.
- Los scripts para PowerShell 5.1 usan UTF-8 con BOM.
- Mantené los recursos de marca locales. Al cambiar el logo, revisá los dos tamaños de canal, la pantalla de inicio, la cabecera y el acceso del teléfono.
- Usá `gateway/wrangler.jsonc` si preparás el acceso opcional. La instalación local funciona sin ese servicio.

## Compatibilidad del servidor

El archivo de bloqueo fija el árbol de instalación. Se conservó `torrent-stream` 1.2.1 con versiones compatibles de `parse-torrent`, `mkdirp` y `ws` en `overrides`. El actualizador usa `npm ci` sin scripts de instalación ni dependencias opcionales. La prueba `server/test/compat.test.js` usa un archivo sintético, un magnet local, metadatos en caché y lectura por rango sin contactar trackers.

Al revisar las dependencias, tené en cuenta el [aviso de seguridad de ip](https://github.com/advisories/GHSA-2p57-rm9w-gvfp). La dependencia está presente a través del motor. La revisión no encontró llamadas a `isPublic` desde el cliente. Evitá aplicar `npm audit fix --force` sin volver a probar el motor en la arquitectura de destino.
