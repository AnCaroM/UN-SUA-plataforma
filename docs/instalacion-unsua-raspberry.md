# Instalación UN-SUA en Raspberry

La fuente de producción es el SAJ R6 conectado por USB–RS485. Seguir [README.md](../README.md) y [saj.md](saj.md) para dependencias, servicios y captura; [acceso-remoto-cloudflare.md](acceso-remoto-cloudflare.md) para acceso remoto.

`bash scripts/install-rpi.sh` prepara dependencias, ejecuta las pruebas y compila el panel. No inicia procesos ni genera lecturas. `bash scripts/install-saj-service.sh` instala el servicio del recolector para el usuario un-sua, grupo dialout y ruta /home/un-sua/UN-SUA. Requiere contraseña de administrador en la terminal.

Los servicios `unsua-saj` y `unsua-web` deben estar habilitados. Conservar los datos de `data/`, la configuración de Cloudflare y `web/.env.local`. No abrir los puertos del inversor ni desactivar la autenticación del panel para hacer una actualización.
