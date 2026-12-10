# Administración local de Firebase — TareaFácil U3

Esta herramienta es independiente del cliente Ionic. Su propio package.json y node_modules contienen Firebase Admin SDK; no se importa desde src ni se incluye en el APK. No utiliza Cloud Functions ni cambia el plan Spark.

## Preparación manual posterior

Mantén el archivo de credenciales fuera de este repositorio y de cualquier carpeta pública. Esta herramienta no crea ni copia credenciales. Necesita una cuenta autorizada para consultar usuarios y actualizar sus custom claims.

Desde PowerShell, en la raíz del proyecto, configura únicamente la referencia al archivo externo:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = 'RUTA_ABSOLUTA_AL_ARCHIVO_EXTERNO'
```

No pongas esa ruta en código, .env versionados ni documentación con datos personales. No pegues el contenido del archivo en terminal, chats o logs.

Si reinstalas la herramienta, usa `npm ci --prefix scripts/firebase`. Las dependencias del cliente siguen instalándose por separado con el npm ci habitual de la raíz.

## Comandos

Reemplaza ID_PROYECTO por el Project ID de Firebase (no por una API key).

Listar sin modificar usuarios:

```powershell
node scripts/firebase/set-authenticated-role.mjs --list --project ID_PROYECTO
```

Asignar a un usuario de demostración (se puede repetir --uid):

```powershell
node scripts/firebase/set-authenticated-role.mjs --apply --uid UID_USUARIO --project ID_PROYECTO
```

Asignar explícitamente a TODOS los usuarios existentes de ese proyecto:

```powershell
node scripts/firebase/set-authenticated-role.mjs --apply --all --project ID_PROYECTO
```

Sin argumentos o con --help solamente muestra ayuda. --list es de solo lectura. --apply requiere --uid o --all, y ambos modos requieren proyecto explícito. Nunca uses --all si solo quieres habilitar las cuentas de demostración.

La salida contiene únicamente correo, UID y estado del claim. Son datos personales: no publiques capturas con cuentas reales. Los errores del SDK se sustituyen por mensajes genéricos para no exponer credenciales ni detalles de solicitudes. Un código de salida distinto de cero indica fallo; revisa los estados antes de repetir. La ejecución es idempotente y no cambia usuarios que ya tienen el rol correcto.

## Qué cambia

El script recorre todas las páginas de usuarios. Antes de cada actualización vuelve a leer el usuario y combina sus customClaims existentes con `role: 'authenticated'`. Confirma el resultado mediante una lectura posterior. No cambia contraseña, correo, UID, tareas, tablas ni RLS.

Firebase no ofrece en esta operación una actualización condicional atómica de custom claims. No ejecutes simultáneamente otras herramientas que los modifiquen. Una falla de red puede ocurrir después de guardar: el estado se reporta como no confirmado y se puede verificar con --list antes de reintentar. Las asignaciones confirmadas de otros usuarios no se revierten automáticamente.

Los nuevos registros posteriores no reciben el claim automáticamente; hay que ejecutar de nuevo la herramienta para esas cuentas. Después de asignarlo, cierra sesión y vuelve a iniciar sesión para recibir un nuevo ID token; otra opción técnica es forzar getIdToken(true). No se modifica el cliente ni Realtime en esta etapa.

## Pruebas locales sin Firebase

```powershell
npm test --prefix scripts/firebase
```

Estas pruebas usan dobles en memoria: no leen credenciales ni se conectan a Firebase. No ejecutes los comandos administrativos hasta configurar y revisar manualmente las credenciales y el proyecto.
