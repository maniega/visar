<p align="center"><img src="web/public/logo.svg" alt="ViSar" width="260"></p>

# ViSar · Históricos de rendimiento Linux

**ViSar convierte los históricos de `sysstat` en gráficas navegables.** Consulta CPU, memoria, carga, swap, E/S de disco y red desde el navegador, sin instalar un agente adicional ni mantener una base de datos.

- **Resumen** con la última muestra disponible de cada grupo en el intervalo seleccionado.
- **Históricos** de 1, 6 o 24 horas, 7 o 30 días y rangos personalizados.
- **Selección de dispositivo** por CPU lógica, dispositivo de bloque o interfaz de red.
- **Gráficas interactivas** con zoom temporal, cursor sincronizado, ayudas por métrica y temas claro y oscuro.

![Vista de Discos de ViSar con el selector de dispositivo y gráficas de E/S en tema oscuro](docs/visar-discos.webp)

*Vista de Discos en modo demo, con datos sintéticos.*

## Inicio rápido

Requisitos: Linux, Docker con Compose v2 y un directorio con históricos binarios compatibles con `sadf`. En Debian y Ubuntu suele ser `/var/log/sysstat`; en RHEL y derivados, `/var/log/sa`.

Desde la raíz del repositorio:

```sh
SAR_DIR=/var/log/sysstat docker compose up -d --build
```

Abre **<http://localhost:8080>**. Para acceder a un despliegue remoto, puedes usar `ssh -L 8080:127.0.0.1:8080 usuario@servidor`. El puerto se publica solo en loopback y ViSar no incorpora autenticación; si lo expones, ponlo detrás de un proxy autenticado con TLS.

### Demo sin históricos

```sh
docker build -t visar .
docker run --rm -p 127.0.0.1:8080:8080 -e VISAR_DEMO=1 visar
```

La demo genera datos sintéticos y los identifica en pantalla.

## Cómo leer las gráficas

Elige un grupo y un intervalo. Arrastra horizontalmente para consultar un tramo con mayor resolución y pulsa **Restaurar zoom** para volver al intervalo inicial. Puedes ocultar series desde la leyenda y consultar su significado pasando el cursor por sus nombres. Los valores máximo, mínimo y media aritmética se calculan sobre las muestras del intervalo; el trazado conserva los extremos al reducir el número de puntos.

| Vista | Qué muestra |
| --- | --- |
| CPU | Tiempo por modo de ejecución. La tarjeta **CPU activa** excluye tiempo ocioso, espera de E/S y tiempo cedido al hipervisor. |
| Memoria y swap | RAM usada según `sysstat`, RAM disponible y espacio de intercambio ocupado. |
| Carga | Carga media de 1, 5 y 15 minutos, junto con métricas de tareas. Incluye tareas en espera ininterrumpible y no equivale a un porcentaje de CPU. |
| Discos | E/S por dispositivo de bloque: peticiones, lectura, escritura, descartes, latencia, cola y tiempo con E/S. No mide espacio libre ni ocupado. En SSD y RAID, `%util` por sí solo no mide la saturación. |
| Red | Tráfico por interfaz. El resumen suma interfaces en un mismo instante, excepto loopback; el tráfico que atraviesa varias interfaces virtuales puede contarse más de una vez. |

## Configuración y diagnóstico

| Variable | Valor predeterminado | Uso |
| --- | --- | --- |
| `SAR_DIR` | `/var/log/sysstat` | Directorio del host que Compose monta en modo de solo lectura. |
| `SAR_PATH` | `/data/sar` | Ruta que lee el backend dentro del contenedor. |
| `VISAR_DEMO` | `0` | Usa `1` para mostrar datos sintéticos. |

ViSar lee archivos `saDD` y `saYYYYMMDD` sin comprimir. Los informes de texto `sarDD` no se consultan. El proceso del contenedor se ejecuta como UID/GID `65534:65534` y necesita acceso de lectura al directorio y sus archivos.

Si Discos no muestra datos, prueba con un archivo del período afectado:

```sh
docker compose exec visar sadf -V
docker compose exec visar sadf -d -U /data/sar/sa09 -- -d
docker compose logs visar
```

- Adapta `sa09` a un archivo real. `sadf` debe ser compatible con la versión que generó el fichero; la imagen usa el `sysstat` de Debian trixie.
- Si falta la actividad de disco, revisa las opciones de **recogida** de `sadc`: `-S DISK` incluye estadísticas de bloque y `-S XDISK` añade particiones y sistemas de archivos. En Debian, revisa `SADC_OPTIONS` en `/etc/default/sysstat`. Un archivo existente conserva las actividades con las que fue creado; el cambio se comprueba con archivos nuevos.
- Si hay datos para otros dispositivos, comprueba el selector y el rango. Una gráfica que aparece al ampliar el período puede contener únicamente muestras antiguas.

## Desarrollo

Backend en Rust/Axum; interfaz en TypeScript con Vite y uPlot. `sadf` se ejecuta bajo demanda para leer los históricos.

```sh
cargo test --locked
npm --prefix web ci
npm --prefix web run build
```

API: `GET /healthz`, `GET /api/info` y `GET /api/query`. Ejemplo de consulta con fechas Unix en segundos:

```text
/api/query?group=disk&from=1797116460&to=1797183780&device=nvme0n1&points=800
```

Las consultas admiten hasta 366 días, con un tiempo máximo de 60 segundos y hasta dos consultas simultáneas. Las consultas de gráficas tienen un límite de 64 series; seleccionar un dispositivo evita truncar sus métricas en equipos con muchos discos o interfaces. Las gráficas pueden unir huecos de muestreo. Los nombres y métricas disponibles dependen de la versión y la configuración de `sysstat`.

Consulta [CONVENCIONES.md](CONVENCIONES.md) para las convenciones de interfaz y despliegue.
