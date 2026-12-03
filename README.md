# WAIRUA 360 Studio

Inyector de metadatos esféricos para vídeos y fotos **360°, 180°, VR180 y 3D**, con visor en tiempo real, diagnóstico automático y taller de corrección con FFmpeg. Desarrollado para **Wairua Veterinary Precision Medicine**.

![banner](assets/originales/wairua_360_studio_banner.png)

## Descarga

Descarga **[`descargas/WAIRUA 360 Studio.exe`](descargas/)** (Windows 10/11, no requiere instalación): abre el archivo en GitHub y pulsa *Download raw file*. La primera vez SmartScreen puede avisar porque no está firmado: *Más información → Ejecutar de todas formas*.

También hay una versión **HTML** que funciona en Edge/Chrome sin instalar nada (inyecta y previsualiza; el Taller solo genera comandos).

## Vídeo de prueba

[`muestras/Jardin_japones_360_sin_metadatos.mp4`](muestras/) es un jardín japonés 360° (3840 × 1920, 30 s, H.264 + AAC) **sin metadatos esféricos**, listo para probar la inyección, el visor y el Taller. Se genera con los scripts de [`herramientas/video_prueba_360/`](herramientas/video_prueba_360/).

![vista previa](muestras/Jardin_japones_360_vista_previa.jpg)

## Qué hace

- **Metadatos sin recodificar**: Spherical Video V1 (XML GSpherical) y V2 (`st3d`/`sv3d`), audio ambisónico (`SA3D`), XMP GPano para fotos. Mueve el índice `moov` al inicio (faststart). La imagen queda intacta.
- **Formatos**: 360° mono, 360° 3D arriba/abajo y lado a lado, 180° mono, VR180 3D y personalizado (campo y estéreo libres).
- **Visor WebGL**: esfera, plano equirectangular con rejilla y horizonte, pequeño planeta, ojo izquierdo/derecho, anaglifo, captura PNG y fijación de la vista inicial.
- **Diagnóstico**: doble ojo de pez sin unir, relación de aspecto, detección automática de estéreo, bandas negras, >8K, H.264 >4096 px, fps variables, rotación, audio de 4 canales…
- **Taller (FFmpeg)**: ocultar zona (p. ej. 270° visibles) con fondos (universo, negro, color, mini logos, imagen) o recorte real; parche del nadir con logo/color/desenfoque; escalado, fps constantes, recorte temporal, H.265/H.264 con NVENC/QSV/AMF. Inyección automática al terminar.
- **Lote**: procesa una cola de archivos con los mismos ajustes.

## Estructura

| Ruta | Contenido |
|---|---|
| `src/core.js` | Núcleo: parser de cajas MP4/MOV, inyección V1/V2/SA3D, reubicación de `moov` con ajuste de `stco`/`co64`, JPEG GPano. Sin dependencias, funciona en navegador y Node. |
| `src/app.js`, `src/index.html`, `src/style.css`, `src/intro.js` | Interfaz, visor WebGL2, diagnóstico, Taller y pantalla de inicio. |
| `app/*.go` | Lanzador de escritorio en Go: servidor local en 127.0.0.1 con token, ventana Edge/Chrome en modo app, diálogos nativos de Windows, ensamblado en streaming, trabajos FFmpeg. |
| `assets/` | Logos, icono, mascota (recortes) y originales. |
| `test/` | Pruebas del núcleo (Node) y de la interfaz (Playwright). |
| `descargas/` | Ejecutable de Windows, versión HTML y `LEEME.txt` para usuarios. |
| `muestras/` | Vídeo 360 de prueba sin metadatos y su vista previa. |
| `herramientas/video_prueba_360/` | Generador procedural (Python + FFmpeg) del vídeo de prueba. |
| `docs/capturas/` | Capturas de la interfaz. |

## Compilar

Requisitos: Python 3, Go ≥ 1.22, Node ≥ 18 (para el icono: `npm i resedit pe-library` en `/tmp/rs` o ajusta la ruta en `tools_icon.mjs`).

```bash
python3 build.py          # genera app/web/index.html y dist/WAIRUA 360 Studio (navegador).html
python3 build.py --exe    # además compila dist/WAIRUA 360 Studio.exe (windows/amd64) con icono
```

Prueba del núcleo: `node test/run.js entrada.mp4 salida.mp4 '{"stereo":0}'`.

## Notas

- NVENC con FFmpeg 9.x requiere driver NVIDIA ≥ 610.
- Registro: `%LOCALAPPDATA%\Wairua360\wairua360.log`.

© 2026 Wairua Veterinary Precision Medicine S.L.
