# Convenciones compartidas PodMon ↔ ViSar

PodMon y ViSar son **repositorios independientes** y **no comparten código**. Esta
convención define la estética, el comportamiento de las gráficas y la infraestructura
comunes. **PodMon es la referencia**: si hay que alinear algo, se cambia ViSar; PodMon
no se toca salvo decisión de producto. Si cambia aquí, cópialo también en el otro repo.

> Nota: en ViSar los colores se expresan como variables CSS (`--bg`, `--panel`, …) por
> comodidad; en PodMon van en línea. Los **valores son los mismos**.

## Frontend

- Stack: TypeScript + Vite + uPlot, sin framework. Documentos `<html lang="es">`.
- Tema: oscuro por defecto; clase `light` en `<body>`; botón `#theme`; persistir en
  `localStorage` con clave `<app>-theme`; respetar `prefers-color-scheme`.
- Tipografía: `system-ui`; tamaño base 14 px.
- **Colores** (valores de PodMon; en claro, los de PodMon):
  - oscuro: `bg #0b141e · panel #14212e · line #263547 · muted #94a3b8 · text #e2e8f0 · accent #56e0c1`
    - controles: fondo `#203345`, borde `#40536a`; activo: fondo `#1e4b5e`, borde `#38bdf8`, texto `#eaf7ff`
  - claro: `bg #f1f5f9 · panel #fff · text #14212e · controles #e2e8f0`, activo `#bae6fd`/`#0284c7`
- **Paleta de series** (orden fijo; los dos primeros son los de PodMon):
  `['#38bdf8','#56e0c1','#f4b85c','#b99aff','#f07891','#8bcf66']`
- Formato numérico: locale `es-ES`, unidades legibles.
- Radios: tarjetas `10px`, controles `6px`.

### Disposición (layout)
- `header`: logo **wordmark** de `250×65` mostrado a `210px`, estado a la derecha
  (`margin-left:auto`) y botón de tema. Padding `12px 24px`, borde inferior `--line`.
- `main`: rejilla `240px minmax(0,1fr)`, `gap:20px`, `padding:20px`, `align-items:start`.
- `aside` (barra lateral): tarjeta (`--panel`, borde `--line`, radio `10px`, padding `12px`),
  `position:sticky; top:20px`, scroll interno con barra oculta; navegación como botones a
  ancho completo (`display:block; text-align:left`, margen `5px 0`). En PodMon son
  pods/contenedores; en ViSar, los grupos de métricas (con filtro) más el panel Resumen.
- `section`: barras `.toolbar` (título `h2#title` con `margin-right:auto`, spinner,
  **desplegable de periodo `#range`**, botones de acción y `#zoom`) y `.toolbar.panels`
  (intervalo desde/hasta y dispositivo). El `#range` es un `<select>` con las mismas
  etiquetas: 1 hora · 6 horas · 24 horas · 7 días · 30 días.
- `#charts`: **una gráfica por fila** en ambos (`grid-template-columns:1fr`, `gap:12px`).

### Gráficas (uPlot)
- Series: `{label, stroke: PALETA[i], width: 1.5, spanGaps: true, points:{show:false}, value: <unidad>}`.
- **Sin puntos fijos**: solo aparece el punto del cursor al pasar el ratón.
- Ejes: X temporal; Y con `values` (unidades) y `size` autoadaptable (medir el texto con
  un canvas + ~14 px). Colores de eje **adaptativos** con `--axis`/`--grid` (oscuro
  `#94a3b8`/`#334155`; claro `#475569`/`#d5e0e6`).
- Fuente del eje: `12px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`.
- Cursor **sincronizado** entre gráficas: `sync:{key:<app>}`.
- **Leyenda fija**: valores `11ch`, celda de tiempo `18ch`, cifras tabulares.
- **Selección/zoom** resaltada: `background rgba(56,189,248,.22)`, `border rgba(56,189,248,.6)`;
  con *debounce* si dispara consultas.
- Bajo cada gráfica: **max/min/avg** de la ventana visible (`.stats`/`.stat` con punto de color).
- **Tooltip del título**: descripción **mínima** de la gráfica (qué se ve), vía `title`.
- **Tooltip de la leyenda**: al pasar el ratón por cada fila se describe esa serie con un
  tooltip **propio** (`.tip`, inmediato; no depender del `title` nativo sobre `<tr>`, que
  no es fiable): qué es la métrica **y si es mejor alto, bajo u objetivo** (p. ej. `%idle`:
  más alto es mejor; `await`: más alto es peor; `swap`: lo ideal es 0).
- Scrollbars finas; ocultarlas en paneles de scroll internos.
- Elementos comunes: `.spinner` (carga), zona de avisos (`#message` en PodMon, `#notice` en ViSar).

## Infraestructura
- **Todas las etapas sobre trixie** (Debian 13; nada de bookworm): build web
  `node:26-trixie-slim` (LTS «Lithium»), build backend `rust:1.100-trixie`, imagen final
  `debian:trixie-slim`. Compilar y ejecutar en la misma release evita diferencias de glibc.
- Lockfiles comprometidos: `npm ci` y `cargo --locked`.
- `.gitignore` y `.dockerignore` excluyendo `node_modules/`, `dist/`, `target/`.
- Contenedor: `read-only`, `cap_drop: ALL`/`DropCapability=ALL`, `no-new-privileges`,
  escucha en loopback; sin autenticación integrada.
- `HEALTHCHECK` con `bash -c '</dev/tcp/127.0.0.1/8080' || exit 1`.
- Límite de memoria objetivo: **128 MiB**.

## Desviaciones aceptadas (por diseño)
- Origen de datos: PodMon agrega cgroups v2 en SQLite; ViSar lee SAR con `sadf` bajo demanda.
- Despliegue: PodMon usa Quadlet/Podman rootless; ViSar usa Docker Compose.
- Usuario del contenedor: PodMon corre como root dentro del usuario namespace (necesita
  leer el directorio de datos 0700 del usuario); ViSar corre como `65534:65534`.
- Funciones específicas: PodMon (pods/contenedores, emojis de estado, auto-refresh; memoria
  como uso sin caché `memory.current − inactive_file`, como `podman stats`, y panel
  Procesos con `pids.current`); ViSar (grupos de métricas, selector de dispositivo, panel
  Resumen, ayuda por métrica). ViSar marca la muestra si una serie tiene un solo
  punto, porque en ese caso no hay un tramo de línea que dibujar.

## Checklist al cambiar la UI (o la infraestructura)
1. El cambio va en PodMon primero; luego se replica en ViSar (o se anota como desviación).
2. `npm run build` en ambos.
3. `cargo test` en ambos.
4. Revisa tema claro y oscuro; confirma que no hay puntos fijos.
