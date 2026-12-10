# Auditoría de seguridad

## Evaluación académica del 8 de diciembre de 2026

El estado documentado fue **parcial**. La evaluación registró 13 comprobaciones remotas históricas favorables sobre autenticación, JWT y RLS. Quedaron pendientes el cifrado aplicativo de tareas y fotos, la desactivación de copias de seguridad para el APK de depuración, pruebas adicionales de revocación de JWT y el tratamiento de dependencias con avisos.

| Árbol analizado | Moderadas | Altas | Críticas |
|---|---:|---:|---:|
| Proyecto completo | 17 | 12 | 4 |
| Dependencias de producción | 0 | 6 | 0 |
| Appium | 18 | 3 | 0 |
| Herramienta administrativa | 0 | 1 | 0 |

Las cifras son históricas y corresponden a árboles distintos. La tabla no refleja un escaneo actual de dependencias.

## Revisión para publicación

Se revisaron patrones de credenciales privadas, JWT, rutas locales y datos identificables en el código y el HTML. Se inspeccionaron las imágenes únicas del dashboard y se reexportaron los recortes aprobados, sin sus metadatos originales. Las imágenes reservadas se sustituyeron por avisos, manteniendo sus posiciones y dimensiones. El PDF conserva sus seis páginas con las zonas reservadas cubiertas y rasterizadas. Se verificó la firma del APK y se inspeccionaron los recursos web, los DEX y el manifiesto en busca de patrones de secretos.

La configuración de cliente de Firebase y Supabase usa identificadores públicos. La autorización de los datos depende del backend y de las políticas vigentes. El APK se distribuye como compilación de depuración para evaluación académica.
