# Monitor DEFCON global

Panel geopolítico con globo 3D pensado para emitirse en OBS. Claude elabora cada hora un parte de situación con búsqueda web y fuentes citadas, lo convierte en datos (nivel estimado, focos de conflicto con coordenadas, titulares) y el panel los muestra junto a indicadores de fuentes abiertas.

El nivel es una **estimación de IA a partir de fuentes públicas, no un nivel DEFCON oficial**. El panel lo indica siempre.

## Qué hay en el panel

| Parte | Fuente |
| --- | --- |
| Nivel estimado, resumen, motivo y focos activos | Claude Opus 5.5 con búsqueda web, en dos pasos: investigación con citas y conversión a JSON validado |
| Marcadores del globo | Coordenadas de cada foco devueltas por Claude |
| Coordenadas bajo el cursor (GMS y UTM, WGS84) | Calculadas en el navegador a partir del punto del globo |
| Temperaturas en Washington, Pekín y Teherán | Open-Meteo (sin clave) |
| CO₂ | NOAA, media diaria de Mauna Loa (sin clave) |
| Incendios activos y zona de mayor concentración | NASA FIRMS, VIIRS 24 h (clave gratuita) |
| Titulares | GDELT, artículos en español de las últimas 24 h (sin clave); si falla, los titulares del parte |
| Gráficos de los últimos 7 días | Historial local o Google Sheets |

## Puesta en marcha

Necesitas Node.js 20 o superior.

```bash
npm install
cp .env.example .env   # y rellena los valores
npm start              # http://localhost:3000
```

Variables principales de `.env`:

- `ANTHROPIC_API_KEY`: obligatoria. Sin ella el panel muestra qué falta.
- `ADMIN_TOKEN`: clave del modo administrador. Sin ella las acciones de administrador están desactivadas.
- `INTEL_TTL_MINUTES`: minutos entre partes automáticos (60 por defecto). Cada parte consume créditos de Claude.
- `FIRMS_MAP_KEY`: [clave gratuita de NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/api/map_key/). Sin ella solo falta el dato de incendios.

## Uso en OBS

Añade una fuente **Navegador** con la URL `http://localhost:3000` a 1920 × 1080.

El recuadro verde para croma ("News Stream") está **oculto por defecto**. Aparece si:

- la URL lleva `?newsstream=1`, por ejemplo para una escena concreta de OBS (`?newsstream=0` lo fuerza a ocultarse), o
- el administrador marca **Recuadro de vídeo (OBS)** en el panel. La preferencia se recuerda en ese navegador.

En OBS, usa **Interactuar** sobre la fuente para pulsar los controles.

## Modo administrador

Pulsa **Administrar** e introduce `ADMIN_TOKEN`. Se desbloquean:

- preguntas al analista sobre el parte actual,
- resumen ejecutivo, previsión de escenarios y traducción al inglés,
- lectura en voz alta (síntesis de voz del navegador, sin coste),
- **Actualizar parte ahora**, que fuerza un parte nuevo,
- el interruptor del recuadro de vídeo.

Las acciones que consumen créditos de Claude solo funcionan con la clave de administrador. Los visitantes solo leen el parte guardado en caché.

## Historial en Google Sheets y alertas por Gmail

1. Sigue las instrucciones de `integrations/google-apps-script.gs` para crear la hoja y publicar el script como aplicación web.
2. Pon la URL `/exec` en `SHEETS_WEBHOOK_URL` y la misma cadena que la propiedad `TOKEN` del script en `SHEETS_WEBHOOK_TOKEN`.
3. Si defines `ALERT_EMAIL` en el script, recibirás un correo cada vez que el nivel estimado empeore (por ejemplo, de 3 a 2).

Sin Sheets, el historial se guarda en `data/history.json`.

## Despliegue en Vercel

El proyecto es compatible tal cual: `api/*.js` son las funciones y `vercel.json` fija la duración máxima y las cabeceras de seguridad. Configura las mismas variables en el proyecto. En Vercel el disco no es persistente, así que conviene activar Google Sheets para conservar el historial.

## Pruebas

```bash
npm test
```

Cubren los lectores de cada fuente de datos, el flujo con Claude (búsqueda, reanudación de turnos pausados, salida estructurada, rechazos y errores), el historial y las alertas, la conversión UTM, y que el servidor no expone archivos privados.

## Seguridad

- Ninguna clave llega al navegador; todas las llamadas a Claude salen del servidor.
- Todo el texto del modelo y de las fuentes se inserta como texto, nunca como HTML, y solo se enlazan URLs `http(s)`.
- Hay una política de seguridad de contenido (CSP) que limita scripts, estilos y conexiones.
- La clave de Gemini de la primera versión sigue en el historial de git: revócala en Google AI Studio si aún no lo has hecho.
