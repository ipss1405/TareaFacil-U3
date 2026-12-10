# Pruebas de seguridad controladas — EVA 3

## Alcance y límites

Solo el proyecto Firebase tareafacil-u3 y la tabla public.tasks_u3 configurada en src/environments/supabase.config.ts.
No se usa service-role, no se consulta tasks de EVA 2, no se cambia RLS ni se modifican tareas existentes.
Las solicitudes de escritura se limitan a UUID temporales nuevos generados por esta ejecución.
Hay un límite de 45 solicitudes de prueba y un timeout de 12 segundos por solicitud; no hay fuerza bruta, carga ni DoS.

## Pruebas locales

Desde la raíz del proyecto:

    npx ng test --watch=false --filter=EVA3
    node scripts/security/scan-client-secrets.mjs

El escáner informa rutas y categorías, nunca valores de secretos. Inspecciona el árbol actual (incluidos archivos ignorados), src/assets, www y assets Android. Excluye node_modules, .git y .angular; no verifica el historial Git ni demuestra ausencia absoluta de todos los formatos posibles de secretos. Las API keys públicas de Firebase y la publishable key de Supabase son configuración cliente y no equivalen a claves administrativas.

## Pruebas reales, solo con cuentas demo existentes

Dependencia administrativa reutilizada: firebase-admin del paquete independiente scripts/firebase.
Configurar GOOGLE_APPLICATION_CREDENTIALS con el archivo externo existente; nunca copiarlo al repositorio.
El script valida que ese archivo sea una cuenta de servicio del proyecto tareafacil-u3. No imprime ni persiste su contenido.

    node scripts/security/test-tasks-u3-rls.mjs --run --project tareafacil-u3 --user-a UID_DEMO_A --user-b UID_DEMO_B

Las cuentas deben existir, estar habilitadas y utilizar correos terminados en @example.test.
Se crean tokens personalizados de prueba usando Admin SDK LOCAL y se intercambian por ID tokens reales de Firebase, conservados solo en memoria. No se asignan claims, no se cambian contraseñas ni se revocan sesiones. El intercambio puede actualizar la metadata de último acceso de las cuentas demo.
Esto comprueba autorización con identidades Firebase reales; no sustituye una prueba del login con contraseña.

El SDK con applicationDefault no pudo firmar usando IAM (auth/insufficient-permission); por ello el script firma localmente con la clave externa mediante cert, sin conceder permisos adicionales ni exponerla. Firebase Admin SDK permanece fuera del cliente.

El resultado JSON solo muestra escenarios, estados HTTP/SQLSTATE, presencia de claims y UUID de filas temporales.
Las dos filas de control se marcan primero con deleted_at (para emitir una actualización compatible con Realtime) y se eliminan físicamente al terminar, incluso ante errores. La limpieza distingue un DELETE confirmado de un UUID que nunca llegó a insertarse. Si la red impide confirmar la limpieza, el script devuelve error y documenta los UUID pendientes; revisarlos en tasks_u3.

## Inspección de políticas desplegadas

Ejecutar inspect-tasks-u3-rls.sql en el SQL Editor del proyecto Supabase y conservar el resultado como evidencia.
La consulta es exclusivamente SELECT: muestra relrowsecurity, políticas USING/WITH CHECK y grants.
No se dispuso de conexión SQL ni de Supabase Management API en la sesión de pruebas; por ello no se certifica aquí el texto exacto desplegado.

La regla esperada compara owner_id con auth.jwt()->>'sub', y valida emisor y audiencia del proyecto Firebase.
USING filtra filas existentes para SELECT/UPDATE/DELETE; WITH CHECK impide INSERT y cambios de propietario no autorizados.
Los resultados de red prueban el aislamiento observado y el rechazo SQLSTATE 42501, pero no permiten reconstruir todas las expresiones SQL de las políticas.

## Resultados observados — 2026-11-30

- Dos cuentas demo: sub, iss, aud y exp presentes y verificados; role ausente en ambas.
- Lectura cruzada: HTTP 200 con lista vacía.
- UPDATE y DELETE cruzados: HTTP 200 sin filas afectadas; datos originales verificados como propietario B.
- INSERT con propietario ajeno: HTTP 401 y SQLSTATE 42501; ninguna fila creada.
- Sin JWT: HTTP 200 con lista vacía para las filas temporales; no es un rechazo HTTP, pero no se exponen datos.
- Token inválido y firma manipulada: HTTP 401.
- Intento de cambiar owner_id de A a B: HTTP 401 y SQLSTATE 42501; propietario original conservado.
- completed con tipo inválido: HTTP 400.
- Dos fixtures propios creados y eliminación física confirmada en la ejecución final.
- Ninguna tarea ajena a los fixtures fue modificada.
- Las pruebas locales comprueban campos vacíos, fecha inválida, tipos externos manipulados, aislamiento, propiedad al importar y salida HTML como texto.

No se encontró una evasión de autorización en estos escenarios. Esto no es un pentest exhaustivo ni certifica todos los controles del backend.
La ausencia de role es una configuración pendiente para Realtime: no se asignó automáticamente porque no es necesario modificar usuarios para estas pruebas. La afirmación previa de Realtime operativo no se verificó en esta ejecución.
