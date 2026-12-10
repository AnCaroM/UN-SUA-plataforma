# Acceso remoto a UN-SUA con dominio y autenticación

Estado verificado el 22 de noviembre de 2026. El panel está publicado en `https://panel.un-sua.online`, protegido por Cloudflare Access y por la validación JWT de la aplicación. Los servicios `unsua-web`, `unsua-saj` y `cloudflared` están operativos en la Raspberry. El acceso al panel usa correo autorizado y código de un solo uso. Los correos permitidos se conservan en la política de Cloudflare y en la configuración privada del servidor; ambas listas deben coincidir para que una cuenta pueda entrar.

## Inicio de sesión

Navegador → Cloudflare Access (correo autorizado + código de un solo uso) → Tunnel → panel local en la Raspberry. Cloudflare gestiona el envío del código y la sesión; UN-SUA no guarda contraseñas ni envía correos. La Pi valida el JWT firmado de Access, su emisor, audiencia, caducidad y correo autorizado. No basta presentar una cabecera con un correo.

El panel completo, sus peticiones de navegación y las API de lecturas reales, CSV, chat y sesión requieren autenticación en modo remoto. Se comprueba en el proxy de Next.js y de nuevo en cada API. Las operaciones POST requieren el origen configurado. Actualmente todos los correos permitidos tienen las mismas capacidades, incluida consulta de mediciones y uso de IA; no hay roles de lector/administrador ni registro abierto.

La adquisición sigue siendo local e independiente del inicio de sesión. Tunnel no publica Modbus, SQLite ni Ollama. El canal `ssh.un-sua.online` tiene una aplicación y política de Access independientes; autorizar un correo al panel no le concede acceso SSH. El tráfico del panel y sus respuestas pasa por Cloudflare; no equivale a acceso directo entre navegador y Pi.

## Configuración en Cloudflare, antes de publicar

1. Esperar que `un-sua.online` figure como activo. Conservar los registros de correo u otros servicios existentes.
2. Entrar a Cloudflare One/Zero Trust y seleccionar el plan gratuito apropiado. Elegir un nombre de equipo; anotar su dominio exacto `https://NOMBRE.cloudflareaccess.com`.
3. Habilitar el método de identidad **One-time PIN**.
4. Crear una aplicación **Access → Applications → Self-hosted**, llamada UN-SUA, para **todo** `panel.un-sua.online`, sin limitarla a una ruta. Sesión inicial sugerida: 8 horas.
5. Crear una política **Allow** que incluya únicamente los correos exactos autorizados. No usar Everyone, Bypass ni dominios de correo completos. Asegurarse de que One-time PIN esté habilitado para esta aplicación.
6. Copiar el **Application Audience (AUD) Tag**. No es el identificador del túnel ni su token secreto.

El nombre del equipo y AUD están configurados en el servidor y en el borrador privado local. El correo autorizado se guarda únicamente en el borrador privado `web/.env.remote.local` del Mac, excluido de Git; no se publica en esta guía. Este archivo no se carga automáticamente ni activa el acceso remoto. Al preparar la Pi, trasladar su contenido de forma privada a `.env.local` y completar los identificadores. No inventarlos. La política de Access y la lista del servidor deben coincidir.

## Activar la comprobación en la Raspberry

Actualizar el código y dependencias y compilar el panel antes de reiniciarlo. Mantener la terminal SSH abierta para corregir configuración si fuera necesario.

```sh
cd ~/UN-SUA/web
npm ci
UNSUA_LOW_MEMORY=1 NODE_OPTIONS=--max-old-space-size=1024 npm run build
cp .env.remote.example .env.local
chmod 600 .env.local
nano .env.local
```

Completar los cuatro valores de Cloudflare y el correo en `.env.local`. El archivo ya contiene `UNSUA_AUTH_MODE=cloudflare` y `UNSUA_PUBLIC_ORIGIN=https://panel.un-sua.online`. Configuración incompleta bloquea el acceso; no lo desactiva silenciosamente. Next.js carga `.env.local` al iniciar. Reiniciar el proceso real del panel, o `sudo systemctl restart unsua-web` si el servicio está instalado.

El servidor debe seguir escuchando exclusivamente en `127.0.0.1:3100`. En modo Cloudflare no hay excepción de autenticación para localhost: una petición directa sin JWT debe devolver 401 o 403. El SSH continúa disponible para mantenimiento.

## Conector Tunnel en la Pi

1. En Cloudflare, crear un túnel administrado con conector `cloudflared`, llamado `unsua-rpi`.
2. Elegir Linux/Debian ARM64 y seguir las instrucciones de instalación que muestre la cuenta. No instalar la variante x86 del Mac.
3. Ejecutar la instalación del servicio del conector **en la Raspberry**. El token del conector es secreto: no copiarlo al chat, al repositorio ni a capturas; si se filtra, rotarlo. No usar un Quick Tunnel temporal para este despliegue.
4. Publicar únicamente `panel.un-sua.online` hacia el servicio **HTTP `localhost:3100`**. Mantener Host público `panel.un-sua.online`; no sobrescribirlo por localhost. El salto local HTTP no sale de la Pi; el acceso del usuario es HTTPS.
5. Si aparece la opción de validar Access en el conector, activarla para la aplicación correspondiente. La validación de UN-SUA permanece activa también.
6. Confirmar que la aplicación Access de ese mismo hostname ya protege todas las rutas antes de habilitar el hostname público.

No se necesita abrir puertos entrantes en el router. Configurar inicio automático del panel y del conector por separado; instalar cloudflared no inicia Next.js ni el recolector.

## Pruebas de aceptación

- Ventana privada desde otra red: `https://panel.un-sua.online` pide identificación; el correo autorizado recibe código y entra.
- Correo distinto: no consigue acceder. Conservar la allowlist del servidor incluso si se amplía por error la política de Cloudflare.
- Sin sesión: abrir directamente `/api/saj`, `/api/chat` y `/api/session` tampoco entrega datos. Cloudflare puede mostrar su login en vez de JSON.
- Con sesión: navegación, lecturas reales y descarga CSV funcionan; el chat requiere además su proveedor Ollama. El chat requiere además su proveedor Ollama disponible; autenticar no instala ni arranca el modelo.
- Cerrar sesión con el botón del panel y comprobar el acceso desde ventana privada. El enlace `/cdn-cgi/access/logout` lo procesa Cloudflare; la revocación administrativa y la expiración no deben confundirse con borrar cookies locales.
- Reiniciar la Pi y verificar panel, conector y adquisición. Desconectar internet: la captura local debe seguir, pero el acceso remoto y una nueva validación que necesite claves de Cloudflare pueden fallar.

## Desarrollo local y recuperación

Sin `UNSUA_AUTH_MODE`, se usa el modo `local`: permite únicamente los hosts localhost/127.0.0.1 con puertos 3100/3101 y rechaza peticiones identificadas como Cloudflare. Así se conserva el flujo previo de desarrollo y túnel SSH, sin habilitar el dominio público por defecto. No es una barrera frente a otros procesos del propio equipo ni reemplaza permisos del sistema operativo. Nunca quitar cabeceras de Cloudflare o cambiar Host a localhost para evadir la validación.

Para recuperar acceso tras un error, corregir `.env.local` por SSH y reiniciar. Para volver intencionalmente a modo local, detener primero el conector público, cambiar `UNSUA_AUTH_MODE=local` y reiniciar el panel. No dejar un despliegue público en modo local.

## Validación del código

```sh
cd web
npm run test:auth
npm run build
```

Las pruebas usan claves RSA efímeras y tokens sintéticos: verifican firma, caducidad, emisor, audiencia, allowlist, configuración incompleta, cabeceras falsificadas y origen de operaciones POST. No necesitan credenciales ni envían correos. La prueba real de código por correo/túnel requiere completar la configuración en la cuenta y la Pi.

Referencias: [Validación JWT de Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/), [aplicación web con PIN por correo](https://developers.cloudflare.com/cloudflare-one/setup/secure-private-apps/private-web-app/), [políticas de acceso](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/), [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/).

## Apariencia del inicio de sesión

La pantalla donde se escribe el correo y el código la sirve Cloudflare desde su propio dominio, no la Raspberry. Lo que se puede cambiar depende del plan de Zero Trust. Lo que sí controla el panel es la página que se muestra cuando el acceso se rechaza después de entrar.

### 1. Imágenes de marca públicas

Cloudflare solo puede mostrar el logotipo si lo descarga sin sesión. El panel publica únicamente `/marca/*.png|svg|webp` (logotipo, isotipo y fondo; nada de datos) y sigue exigiendo sesión en todo lo demás (`isPublicBrandAsset` en `web/lib/access.mjs`, con pruebas).

1. Desplegar primero el código que incluye `web/public/marca/`.
2. En Cloudflare One → Access controls → Applications, crear otra aplicación **Self-hosted** llamada `UN-SUA marca`, con dominio `panel.un-sua.online` y ruta `marca`.
3. Darle una sola política con acción **Bypass** e Include → Everyone. Solo afecta a esa ruta; la aplicación principal y su política Allow no cambian.
4. Comprobar desde una ventana privada que `https://panel.un-sua.online/marca/unsua-horizontal-color.png` muestra el logotipo y que `https://panel.un-sua.online/inversor` sigue pidiendo inicio de sesión.

### 2. Página de Cloudflare en el plan gratuito

Zero Trust → Reusable components → Custom pages → **Access login page** → Manage. Se aplica a todas las aplicaciones de Access de la cuenta. Valores sugeridos:

| Campo | Valor |
|---|---|
| Nombre de la organización (junto al logo) | `UN-SUA` |
| Logotipo | `https://panel.un-sua.online/marca/unsua-isotipo-color-512.png` (isotipo, sin el texto) |
| Encabezado | `Escribe tu correo autorizado y te enviaremos un código de un solo uso.` |
| Pie | `Acceso solo para correos autorizados. Si necesitas entrar, pide acceso al equipo del proyecto.` |
| Color de fondo y de texto | Vacíos. Sin colores propios, Cloudflare sigue el modo claro u oscuro del dispositivo; con un color fijo la tarjeta queda siempre blanca. |

El título «Log in to …» usa el nombre de la aplicación de Access del panel, que se llama `Monitorización fotovoltaica` para no repetir UN-SUA. Configuración aplicada el 22 de noviembre de 2026.

Revisar la vista previa antes de guardar. El plan gratuito no permite cambiar más que esto ni el aspecto del correo con el código.

### 3. Página propia en planes de pago

Con Zero Trust Pay-as-you-go o Enterprise se puede usar una plantilla HTML. La de UN-SUA está en `deploy/cloudflare/access-login.liquid.html`: el mismo fondo, tarjeta y logotipo del panel, con el recuadro de correo de Cloudflare (`<cf-access-authbox>`) dentro. Requiere el paso 1.

1. Reusable components → Custom pages → Access custom pages → Manage → Create custom page, tipo **Login**.
2. Pegar el contenido del archivo, revisar Variables y Problems y publicar.
3. En la aplicación UN-SUA → Additional settings → Custom block pages, elegir Login page = la página creada.

Cloudflare no muestra una vista previa renderizada; si la plantilla falla, vuelve a su página estándar sin cambiar quién puede entrar. Probar en una ventana privada después de publicar.

### 4. Rechazos dentro del panel

Si Cloudflare deja pasar a alguien que la Raspberry no acepta (correo fuera de `UNSUA_ALLOWED_EMAILS`, sesión vencida o configuración incompleta), el panel muestra una página de UN-SUA con el motivo y el siguiente paso (`web/lib/auth-page.mjs`), en lugar de un mensaje técnico. Las API siguen respondiendo JSON.

## Página de inicio pública

`https://panel.un-sua.online/inicio` se ve sin iniciar sesión. Es solo presentación: no consulta datos en el servidor y, sin sesión, la tarjeta de lectura en vivo dice «Privado». El panel, las API y la personalización siguen exigiendo sesión.

La Raspberry deja pasar sin sesión solo `GET`/`HEAD` de estas rutas (`publicKind` en `web/lib/access.mjs`, con pruebas):

| Ruta | Qué es |
|---|---|
| `/inicio` | La página (exacta; `/inicio/x` no) |
| `/_next/static/*` | Código, estilos y tipografías compilados de Next. No llevan datos ni secretos. |
| `/assets/fotos/*`, `/assets/logos/*` | Fotos y logotipos de la página |
| `/favicon.ico`, `/icon.svg`, `/apple-icon.png`, `/manifest.webmanifest` | Iconos |

En Cloudflare, una aplicación **Self-hosted** `UN-SUA inicio pública` con esas rutas como destinos y una política **Bypass** → Everyone. **Orden:** primero desplegar en la Pi el código que las acepta y después crear la aplicación. Al revés, `/_next/static` llegaría a la Pi sin sesión y el panel se quedaría sin estilos ni código hasta actualizarla.

Comprobar en una ventana privada que `/inicio` carga con fotos y estilos, y que `/inversor` y `/api/saj` siguen pidiendo inicio de sesión.

## Añadir un correo al panel

1. En Cloudflare One → Access controls → Applications, abrir la política Allow asociada exclusivamente a `panel.un-sua.online`. Añadir el correo exacto a Include → Emails conservando los demás usuarios.
2. En la Raspberry, añadir el mismo correo a `UNSUA_ALLOWED_EMAILS` de `web/.env.local`, separado por coma. Conservar los valores existentes y los permisos 600 del archivo.
3. Reiniciar `unsua-web` para cargar la configuración. No necesita recompilar el panel ni detener el recolector. Verificar que el correo figure en ambas listas y que las peticiones sin sesión sigan rechazadas.

El usuario inicia sesión desde el panel y recibe su código cuando lo solicita. No se requiere enviar una invitación. No modificar la política SSH para habilitar acceso al panel.
