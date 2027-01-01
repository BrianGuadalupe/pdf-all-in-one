# PDF Toolkit

**100% client-side PDF editor, page organizer, merger, splitter & renamer. Nothing leaves your browser.**

## Features

- **Editor** — Cover or erase content, add text, signatures and images, fill form fields. Move, edit, recolor, undo and redo anything you add.
- **Pages** — Reorder, rotate and delete pages using thumbnails.
- **Merge** — Combine multiple PDFs into one. Drag to reorder.
- **Split** — Extract specific pages, ranges, or split every page into a ZIP.
- **Rename** — Rename many PDFs and download them as a ZIP.

Opens password-protected PDFs (files are saved without the password). Works with mouse, touch and keyboard.

## Usage

Open `index.html` in any modern browser, even offline. It is a single file with everything inside: no install, no server.

## Security and privacy

- All processing happens in your browser. A Content Security Policy makes the browser block every outgoing connection, and there are no external libraries or fonts to load.
- **Covering really erases.** By default, pages with covered areas are saved as an image (200 dpi), so the text underneath no longer exists in the file. Links and selectable text on those pages are lost. The document title, bookmarks and attachments are not changed: check them if they may contain private data.
- Deleted or excluded pages are removed from the file, including their form values and images.

## Known limits

- Merging and "every page" splitting turn form fields into fixed text, and bookmarks are not kept.
- Editing a digitally signed PDF invalidates its signature.

## Development

`index.html` is generated; edit `src/` instead. Requires the Node version in `.nvmrc`.

```sh
npm ci
npm run dev     # development server
npm run build   # regenerates index.html — commit it
npm test        # Playwright tests against index.html
```

GitHub Pages serves `index.html` from `main`, so merging to `main` publishes.

Built with [pdf-lib (Cantoo fork)](https://github.com/cantoo-scribe/pdf-lib), [PDF.js](https://mozilla.github.io/pdf.js/) and [JSZip](https://stuk.github.io/jszip/). Includes the [Sora](https://fonts.google.com/specimen/Sora) and Liberation Sans fonts (SIL OFL).

---

# PDF Toolkit (ES)

**Editor, organizador de páginas, unificador, divisor y renombrador de PDFs. 100% en el navegador. Nada sale de tu equipo.**

## Funcionalidades

- **Editor** — Tapa o borra contenido, añade texto, firmas e imágenes y rellena formularios. Mueve, edita, cambia de color, deshace y rehace todo lo que añadas.
- **Páginas** — Reordena, gira y elimina páginas viendo sus miniaturas.
- **Unir** — Combina varios PDFs en uno. Arrastra para reordenar.
- **Dividir** — Extrae páginas específicas, rangos, o divide cada página en un ZIP.
- **Renombrar** — Renombra varios PDFs y descárgalos en un ZIP.

Abre PDFs protegidos con contraseña (se guardan sin ella). Funciona con ratón, dedo y teclado.

## Uso

Abre `index.html` en cualquier navegador moderno, también sin conexión. Es un solo archivo con todo dentro: sin instalación y sin servidor.

## Seguridad y privacidad

- Todo se procesa en tu navegador. Una política de seguridad (CSP) hace que el propio navegador bloquee cualquier conexión al exterior, y no se carga ninguna librería ni fuente externa.
- **Tapar borra de verdad.** Por defecto, las páginas con zonas tapadas se guardan como imagen (200 ppp), así que el texto de debajo deja de existir en el archivo. Esas páginas pierden los enlaces y el texto seleccionable. El título del documento, los marcadores y los archivos adjuntos no se tocan: revísalos si pueden contener datos privados.
- Las páginas eliminadas o excluidas desaparecen del archivo, incluidos sus formularios e imágenes.

## Límites conocidos

- Al unir, o al dividir "cada página", los formularios quedan como texto fijo y no se conservan los marcadores.
- Editar un PDF con firma digital invalida esa firma.

## Desarrollo

`index.html` es un archivo generado: edita `src/`. Hace falta la versión de Node de `.nvmrc`.

```sh
npm ci
npm run dev     # servidor de desarrollo
npm run build   # regenera index.html — inclúyelo en el commit
npm test        # tests de Playwright sobre index.html
```

GitHub Pages sirve el `index.html` de `main`: fusionar en `main` es publicar.
