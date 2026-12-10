# TareaFácil U3

Aplicación académica de gestión de tareas con Ionic, Angular y Capacitor.

## Inicio local

Con Node.js 24 y npm, ejecuta desde la raíz del repositorio:

```bash
npm ci
npm start -- --host 127.0.0.1 --port 8101
```

Abre [la aplicación local](http://127.0.0.1:8101). Para compilar y sincronizar Android con Java 21 y el SDK de Android instalados:

```bash
npm run build -- --configuration production
npx cap sync android
cd android
./gradlew assembleDebug
```

En Windows, usa `gradlew.bat assembleDebug` dentro de `android`.

## Aplicación web en GitHub Pages

- [Abrir la aplicación web](https://ipss1405.github.io/TareaFacil-U3/app/). Las rutas usan el fragmento, por ejemplo `/app/#/login`, para permitir recargas y enlaces directos.
- Ejecuta `npm run build:pages` para generar el sitio en `docs/app/`. El dashboard sigue en `docs/index.html`.
- El registro web no asigna claims personalizados. Durante la comprobación del despliegue, Supabase aceptó las operaciones de una cuenta nueva aunque su token de Firebase no incluía el claim personalizado `role: authenticated`. Si el entorno requiere ese claim, se asigna con Firebase Admin y se refleja tras renovar el token.
- Cámara, selección de archivos, ubicación y persistencia sin conexión dependen del navegador y sus permisos. Los datos locales de una sesión privada desaparecen al cerrarla. La carga inicial de esta versión web requiere conexión. Las pruebas Appium y el APK corresponden a Android.

## Entrega

- [Presentación v12](https://ipss1405.github.io/TareaFacil-U3/). En local, abre el archivo directamente en el navegador.
- [Informe definitivo, edición pública anonimizada](informe/INFORME_EVA3.pdf).
- [Evidencias Android 15](evidencias-appium/android-15/README.md) y [Android 17](evidencias-appium/android-17/README.md).
- [Auditoría de seguridad](AUDITORIA-SEGURIDAD.md).
- [Descarga del APK de depuración](https://github.com/ipss1405/TareaFacil-U3/releases/download/entrega-u3/app-debug.apk). Requiere Android 7.0 o posterior.

## Pruebas

Ejecuta `npm test -- --watch=false` en la raíz para las pruebas Vitest. Para Appium, consulta [la configuración de los emuladores y la ejecución](e2e-appium/README.md). Para las pruebas de autenticación utiliza una cuenta propia de prueba con variables de entorno locales.

La presentación y el informe de este repositorio tienen datos académicos y operativos anonimizados. Las galerías conservan la navegación y señalan las capturas reservadas. Los recortes públicos de Appium y los resultados agregados provienen de la verificación histórica.
