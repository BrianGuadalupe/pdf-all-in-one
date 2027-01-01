# PDF Toolkit

**100% client-side PDF editor, page organizer, merger, splitter & renamer. Nothing leaves your browser.**

## Features

- **Home** — Pick what you want to do (sign, fill in a form, merge…) or drop a PDF and decide afterwards. After saving, carry on with the result in another tool.
- **Edit** — Change the text the PDF already has, with its own font when possible: words flow to the next line as needed. It also works in scans and photos. Fill in forms directly on the page, cover or erase content, add text, signatures (drawn or from a photo) and images. Move, edit, recolor, undo and redo anything you add.
- **Pages** — Reorder, rotate and delete pages using thumbnails.
- **Merge** — Combine multiple PDFs into one. Drag to reorder.
- **Split** — Extract specific pages, ranges, or split every page into a ZIP.
- **Copy text** — From any PDF, also scans and photos (Spanish or English): copy it, or save the same PDF with text you can search and select.
- **Rename** — Rename many PDFs and download them as a ZIP.

Opens password-protected PDFs (files are saved without the password). Works with mouse, touch and keyboard.

## Usage

Open the web page. After the first visit it also works offline, and you can install it as an app from the home screen. When there is a new version the app tells you what has changed and asks whether you want it: until you say yes, it stays as it was.

You can also download `index.html` and open it in any modern browser: it is a single file with everything inside. Opened that way it does not know about new versions.

## Security and privacy

- All processing happens in your browser. A Content Security Policy makes the browser block every connection except with the app's own site, and there are no external libraries or fonts to load. The app only asks its site for its own files: new versions, and the reader of scans (3 MB) the first time you use it.
- **Covering really erases.** By default, pages with covered areas are saved as an image (200 dpi), so the text underneath no longer exists in the file. Links and selectable text on those pages are lost. The document title, bookmarks and attachments are not changed: check them if they may contain private data.
- Deleted or excluded pages are removed from the file, including their form values and images.

## Known limits

- Correcting text moves only the paragraph you change, not what is below it: if the new text does not fit, lines are squeezed a little and the app warns you. In scans, and in PDFs that do not say which letters they use, what you change goes in a similar font over the picture, and the old text stays underneath. Text turned sideways and scripts such as Arabic or Hindi cannot be corrected. To hide private data use Cover, not Correct.
- Reading scans can make mistakes, above all with names, numbers and poor pictures, and does not understand handwriting.
- Merging and "every page" splitting turn form fields into fixed text, and bookmarks are not kept.
- Editing a digitally signed PDF invalidates its signature.

## Development

`index.html` and `sw.js` are generated; edit `src/` instead. Requires the Node version in `.nvmrc`.

```sh
npm ci
npm run dev     # development server
npm run build   # regenerates index.html, sw.js and reader/ — commit them
npm test        # Playwright tests against index.html
```

GitHub Pages serves `main`, so merging to `main` publishes. Before that, write in `src/news.json` what is new: it is what people read when they are asked whether to update.

Built with [pdf-lib (Cantoo fork)](https://github.com/cantoo-scribe/pdf-lib), [PDF.js](https://mozilla.github.io/pdf.js/), [JSZip](https://stuk.github.io/jszip/) and [Tesseract](https://github.com/naptha/tesseract.js-core) (Apache 2.0). Includes the [Sora](https://fonts.google.com/specimen/Sora) and Liberation Sans fonts (SIL OFL) and [Lucide](https://lucide.dev) icons (ISC).

---

# PDF Toolkit (ES)

**Editor, organizador de páginas, unificador, divisor y renombrador de PDFs. 100% en el navegador. Nada sale de tu equipo.**

## Funcionalidades

- **Inicio** — Elige qué quieres hacer (firmar, rellenar un formulario, unir…) o suelta un PDF y decídelo después. Al guardar puedes seguir con el resultado en otra herramienta.
- **Editar** — Corrige el texto que ya tiene el PDF, con su misma letra cuando se puede: las palabras pasan a la línea siguiente si hace falta. También en escaneos y fotos. Rellena formularios sobre la propia página, tapa o borra contenido, añade texto, firmas (dibujadas o de una foto) e imágenes. Mueve, edita, cambia de color, deshace y rehace todo lo que añadas.
- **Páginas** — Reordena, gira y elimina páginas viendo sus miniaturas.
- **Unir** — Combina varios PDFs en uno. Arrastra para reordenar.
- **Separar** — Extrae páginas específicas, rangos, o divide cada página en un ZIP.
- **Copiar el texto** — De cualquier PDF, también escaneos y fotos (en español o en inglés): cópialo o guarda el mismo PDF con texto que se puede buscar y seleccionar.
- **Renombrar** — Renombra varios PDFs y descárgalos en un ZIP.

Abre PDFs protegidos con contraseña (se guardan sin ella). Funciona con ratón, dedo y teclado.

## Uso

Abre la página web. Después de la primera visita también funciona sin conexión, y puedes instalarla como una app desde la pantalla de inicio. Cuando hay una versión nueva, la app te dice qué cambia y te pregunta si la quieres: hasta que digas que sí, se queda como estaba.

También puedes descargar `index.html` y abrirlo en cualquier navegador moderno: es un solo archivo con todo dentro. Así abierto no se entera de las versiones nuevas.

## Seguridad y privacidad

- Todo se procesa en tu navegador. Una política de seguridad (CSP) hace que el propio navegador bloquee cualquier conexión que no sea con la página de la app, y no se carga ninguna librería ni fuente externa. La app solo pide a su página sus propios archivos: las versiones nuevas y el lector de escaneos (3 MB) la primera vez que lo usas.
- **Tapar borra de verdad.** Por defecto, las páginas con zonas tapadas se guardan como imagen (200 ppp), así que el texto de debajo deja de existir en el archivo. Esas páginas pierden los enlaces y el texto seleccionable. El título del documento, los marcadores y los archivos adjuntos no se tocan: revísalos si pueden contener datos privados.
- Las páginas eliminadas o excluidas desaparecen del archivo, incluidos sus formularios e imágenes.

## Límites conocidos

- Al corregir solo se mueve el párrafo que cambias, no lo que hay debajo: si el texto nuevo no cabe, las líneas se aprietan un poco y la app te avisa. En los escaneos, y en los PDF que no dicen qué letras usan, lo que cambias va con una letra parecida encima de la imagen, y el texto antiguo sigue debajo. No se puede corregir texto de lado ni escrituras como el árabe o el hindi. Para ocultar datos privados usa Tapar, no Corregir.
- Al leer escaneos puede haber fallos, sobre todo en nombres, números e imágenes malas, y no entiende la letra a mano.
- Al unir, o al dividir "cada página", los formularios quedan como texto fijo y no se conservan los marcadores.
- Editar un PDF con firma digital invalida esa firma.

## Desarrollo

`index.html` y `sw.js` son archivos generados: edita `src/`. Hace falta la versión de Node de `.nvmrc`.

```sh
npm ci
npm run dev     # servidor de desarrollo
npm run build   # regenera index.html, sw.js y reader/ — inclúyelos en el commit
npm test        # tests de Playwright sobre index.html
```

GitHub Pages sirve `main`: fusionar en `main` es publicar. Antes, escribe en `src/news.json` qué hay de nuevo: es lo que se lee cuando la app pregunta si quieres actualizar.
