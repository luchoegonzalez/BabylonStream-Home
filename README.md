<p align="center">
  <img src="docs/brand/banner.png" alt="BabylonStream" width="100%">
</p>

# BabylonStream

**Streaming local para TV y móvil.** Empezá un episodio en el teléfono y retomalo en el televisor. Una computadora de tu red prepara el video y mantiene sincronizados el progreso y las listas.

El servidor está pensado para equipos modestos, incluso de 32 bits. Analiza cada archivo para elegir entre reproducirlo directamente, cambiar el contenedor, convertir solo el audio o adaptar el video completo.

[Instalación](#instalación) · [Controles](#controles) · [Configuración](docs/configuracion.md) · [Desarrollo](docs/desarrollo.md)

## Qué podés hacer

- **Explorar.** Buscá películas o series, elegí una temporada y compará fuentes por calidad, tamaño y disponibilidad.
- **Continuar viendo.** Inicio muestra hasta 24 títulos pendientes, con un solo capítulo por serie. La tarjeta corresponde al último episodio que viste. Si lo terminás, los anteriores quedan fuera de la fila. Podés retomarlos desde la ficha por el minuto guardado.
- **Pasar al siguiente episodio.** Cuando termina uno, tenés ocho segundos para cancelar con Atrás en el televisor o Cancelar en el teléfono. Mientras corre la cuenta, BabylonStream busca fuentes para el siguiente capítulo.
- **Armar tu lista.** Guardá títulos desde la ficha o conectá una lista pública externa.
- **Elegir audio y subtítulos.** El servidor convierte audio incompatible o sin identificar a AAC estéreo. Podés elegir pistas de subtítulos por idioma y configurar una fuente adicional.

## Instalación

Necesitás una computadora con Node.js 18 o posterior, npm, FFmpeg y FFprobe. Los dispositivos deben poder conectarse a esa computadora por la red local. El catálogo y los proveedores externos necesitan Internet.

### 1. Arrancá el servidor

Con las dependencias del sistema ya instaladas, ejecutá estos comandos desde la raíz del proyecto.

```sh
cd server
npm ci --omit=dev
npm start
```

Comprobá que [el servidor responde](http://localhost:8095/api/ping) y abrí [la web local](http://localhost:8095/web). Para dejarlo encendido como servicio en Debian, seguí la [guía de instalación permanente](docs/configuracion.md#debian).

### 2. Conectá el teléfono

Abrí en el navegador `http://IP_DEL_SERVIDOR:8095/web`. Reemplazá `IP_DEL_SERVIDOR` por la dirección local de la computadora. En **Compartir → Añadir a pantalla de inicio** podés guardar el acceso con el ícono de BabylonStream.

### 3. Instalá el canal de TV

Para el canal necesitás un dispositivo compatible con BrightScript y SceneGraph. Activá el modo desarrollador. Desde la raíz del proyecto generá el paquete según tu sistema.

| Sistema | Comando |
| --- | --- |
| Terminal con sh, zip y unzip | `sh tools/empaquetar.sh` |
| PowerShell | `powershell -ExecutionPolicy Bypass -File tools\instalar-en-tv.ps1` |

Abrí la dirección del televisor en el navegador y subí `BabylonStream.zip` al instalador de desarrollo. Al abrir el canal ingresá la dirección del servidor si todavía no está guardada.

## Controles

| Acción | TV | Móvil |
| --- | --- | --- |
| Buscar | Elegí Buscar en el menú o pulsá ✱ en el catálogo | Tocá Buscar |
| Abrir el menú | Subí desde la primera fila, movete a los lados y confirmá con OK. Abajo vuelve al póster | Usá la barra inferior |
| Quitar de Continuar viendo | Pulsá ✱ sobre la tarjeta y elegí Quitar | Tocá ••• sobre el póster y elegí Quitar |
| Cambiar el orden de las fuentes | Pulsá ✱ en Fuentes | Usá Ordenar |
| Saltar en HLS | Flechas ±30 s o REW/FF ±5 min. OK confirma y Atrás cancela | Usá la barra debajo del video |
| Consultar el progreso en HLS | Abajo muestra la barra y Arriba agrega datos de carga | Mirá el estado sobre el video y el tiempo debajo |
| Retomar | Elegí un título en Continuar viendo y una fuente | Abrí la ficha con el episodio preseleccionado y elegí una fuente |

Quitar una tarjeta de Inicio conserva los minutos guardados en el servidor y no modifica Mi lista. Al volver a reproducir un título, aparece de nuevo. Las marcas antiguas guardadas sólo en el navegador se quitan de ese dispositivo.

**Una reproducción a la vez.** Para equipos de pocos recursos conviene elegir H.264 y una fuente con buena disponibilidad. La barra del televisor muestra el avance en dorado, el tramo preparado en gris claro y el destino del salto en blanco. Al adelantar fuera de ese tramo, el servidor solicita las piezas correspondientes. Si hay cortes, consultá [cómo interpretar los datos de carga](docs/configuracion.md#si-algo-falla).

## Cómo funciona

```text
TV · BrightScript      ─┐
                        ├── HTTP local ── Node.js ── catálogo, fuentes y subtítulos
Móvil · Navegador      ─┘                   ├── FFprobe y FFmpeg
                                            └── lista y progreso en disco
```

BabylonStream es un proyecto independiente. El catálogo y las fuentes se consultan mediante complementos HTTP. El repositorio no incluye películas, series ni credenciales. Usá únicamente fuentes y contenidos que tengas autorización para reproducir y compartir.

El acceso local está abierto por defecto. Podés [vincular cada dispositivo](docs/configuracion.md#vincular-dispositivos) con un código temporal. Usá siempre una red privada de confianza. No expongas el puerto 8095 a Internet. Consultá [qué datos se guardan y qué servicios intervienen](docs/configuracion.md#privacidad).

## Desarrollo y licencia

La [guía de desarrollo](docs/desarrollo.md) explica la estructura, las pruebas y cómo verificar un cambio en los dos clientes. Código bajo [GNU GPL v3](LICENSE).
