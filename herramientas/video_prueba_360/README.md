# Generador del vídeo de prueba 360°

Genera `muestras/Jardin_japones_360_sin_metadatos.mp4`: un jardín japonés procedural en proyección
equirectangular 3840 × 1920 (2:1), 30 s a 30 fps, H.264 + AAC estéreo, **sin metadatos esféricos**,
pensado para probar la inyección, el visor y el Taller de WAIRUA 360 Studio.

Contenido: estanque con koi y reflejos, torii, puente, linterna de piedra, pagoda, cerezos con pétalos
cayendo, arces, pinos, grava rastrillada (karesansui) detrás de la cámara, anillo de bambú, montañas
y nubes en movimiento. Audio: arroyo, brisa, pájaros y shishi-odoshi. Pétalos, koi y audio forman un
bucle perfecto de 30 s.

## Requisitos

Python 3 con `numpy` y `Pillow`, y `ffmpeg` en el PATH.

## Uso

```bash
cd herramientas/video_prueba_360
python3 render_static.py 3840     # escena estática con supermuestreo 2x2 (~4 min) -> static_3840.npz
python3 audio.py 30               # ambiente sonoro -> audio.wav
python3 animate.py 30             # anima y codifica (~7 min) -> Jardin_japones_360_sin_metadatos.mp4
python3 animate.py 30 frame:4.0   # opcional: un solo fotograma de prueba en PNG
```

| Archivo | Función |
|---|---|
| `scene.py` | Definición de la escena (primitivas, materiales, luz, ruido). |
| `render_static.py` | Trazado de rayos equirectangular por bloques; guarda color, cielo, agua y profundidad. |
| `animate.py` | Nubes, agua con reflejo con paralaje y koi, pétalos con prueba de profundidad; envía a FFmpeg. |
| `audio.py` | Síntesis del audio ambiente en bucle. |

## Qué comprobar con el vídeo

- **Costura**: los bordes izquierdo y derecho deben unirse sin línea visible.
- **Nadir**: bajo la cámara hay una piedra pasadera muy estirada; sirve para probar el parche del nadir.
- **Formato**: debe detectarse como 360° monoscópico (no 180° ni estéreo).
