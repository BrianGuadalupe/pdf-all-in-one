# PDF Toolkit

## Premisa: simplicidad para la persona

La complejidad, si hace falta, la absorbe el código. Antes de dar algo por terminado:

- La persona dice qué quiere hacer (firmar, corregir, copiar…), nunca cómo es su archivo por dentro. Si es un escaneo, está girado o le faltan letras, la app se da cuenta y lo resuelve sola.
- Cada opción, casilla, aviso o paso de más tiene que justificarse. Si la app puede decidir bien, decide.
- No se manda a la persona a otra herramienta a preparar el archivo.
- Solo se avisa de lo que cambia su decisión: que algo no cabe, que se va a perder, que no se puede.
- Textos cortos y sin palabras técnicas.

## Otras reglas

- Los archivos no salen del dispositivo. La app solo se conecta con su propia página, para sus propios archivos.
- `index.html`, `sw.js` y `reader/` se generan con `npm run build`: se edita `src/`.
- Subir a `main` es publicar. Antes: pruebas en los tres navegadores y qué hay de nuevo en `src/news.json`.
