# Preparación de la Raspberry Pi 5 y migración de microSD a NVMe

Registro de la configuración de UN-SUA realizada el **24 de octubre de 2026**.
Incluye la instalación y clonación completadas y la verificación de arranque desde NVMe.

## Estado de la instalación

| Paso | Estado y evidencia |
| --- | --- |
| Preparar microSD | Completado con Raspberry Pi Imager 2.0.12: Raspberry Pi OS Lite de 64 bits, usuario, Wi-Fi y SSH. |
| Primer arranque | Completado desde la microSD; acceso SSH operativo. |
| Detectar NVMe | Completado: `lsblk` identifica `nvme0n1`, ADATA SWORDFISH, 232,9 GiB. |
| Copiar sistema al NVMe | Completado con `rpi-clone` 2.0.27. El registro indica `Done with clone to /dev/nvme0n1` y desmontaje de las particiones. |
| Configurar prioridad de arranque NVMe | Completado según confirmación del usuario; el arranque posterior usa el SSD. |
| Confirmar raíz y partición de arranque en NVMe | Completado: `/` en `nvme0n1p2`, `/boot/firmware` en `nvme0n1p1`; raíz de 228 GiB con 213 GiB libres. |
| Instalar UN-SUA y servicios en la Pi | Pendiente. La copia del sistema operativo no instala el proyecto. |

## Hardware utilizado

| Elemento | Identificación |
| --- | --- |
| Ordenador | Raspberry Pi 5, 2 GB de RAM, inicialmente sin sistema instalado |
| Kit | TRASKIT, con fuente PD de 27 W, estuche y enfriador activo |
| Adaptador | Freenove M.2 NVMe Adapter V2 para Raspberry Pi 5 |
| SSD | ADATA SWORDFISH 250 GB, `ASWORDFISH-250G-C`, M.2 2280, NVMe PCIe 3.0 ×4 |
| Medio de instalación inicial | microSD de 16 GB, conectada al lector SD del Mac |

La capacidad comercial y la que informa Linux usan unidades distintas: la
microSD aparece como 14,6 GiB y el SSD como 232,9 GiB. No es pérdida de capacidad.
El manual HP EX900 Plus que apareció en una foto no corresponde al SSD instalado;
la etiqueta y la detección del sistema identifican la unidad ADATA.

Montar el SSD, el adaptador y el cable PCIe con la Raspberry desconectada de la
alimentación. Seguir la orientación del cable indicada por Freenove y comprobar
que la placa, los separadores y el enfriador quedan bien fijados.

## 1. Grabar la microSD desde el Mac

Usar [Raspberry Pi Imager](https://www.raspberrypi.com/software/), descargado del
sitio oficial. La versión utilizada fue 2.0.12.

Seleccionar:

- **Dispositivo:** Raspberry Pi 5.
- **Sistema:** Raspberry Pi OS Lite (64-bit).
- **Almacenamiento:** la microSD de 16 GB. Imager la presentó como
  `Apple SDXC Reader Media`; en el Mac tenía el volumen `NO NAME`.

El nombre del lector no sustituye la comprobación de capacidad. El identificador
`diskN` de macOS puede cambiar; no debe copiarse de otra sesión.

Personalizar antes de escribir:

- Nombre de equipo: `un-sua`.
- Usuario: `un-sua`.
- Contraseña del usuario: introducirla directamente en Imager.
- Wi-Fi: SSID exacto y contraseña de la red local; usar la misma red que el Mac
  para el acceso inicial. Dejar «SSID oculta» desmarcado si la red no está oculta.
- Acceso remoto: activar SSH. En esta instalación se comprobó acceso con contraseña.
- Raspberry Pi Connect: desactivado; no se utilizó para el acceso inicial.
- Localización: para UN-SUA, seleccionar zona horaria `America/Bogota`.

La escritura borra el medio seleccionado. Confirmar únicamente tras identificar
la microSD y comprobar que no hay datos que conservar. Esperar la escritura y la
verificación. Imager confirmó la finalización y expulsó automáticamente la tarjeta.

Las contraseñas, claves privadas y datos de la red no se guardan en este documento.

## 2. Primer arranque y conexión SSH

Con la Raspberry apagada, insertar la microSD y conectar después la fuente USB-C
de 27 W. Esperar aproximadamente 3–5 minutos para el primer arranque.

Desde **Terminal del Mac**:

```sh
ssh un-sua@un-sua.local
```

En la primera conexión, SSH solicita aceptar la identidad del equipo. Verificar
que se está conectando a la Raspberry recién configurada; introducir después la
contraseña del usuario. La contraseña no muestra caracteres mientras se escribe.

Una vez dentro, los comandos siguientes se ejecutan **en la Raspberry**, en la
sesión cuyo prompt se mostró como `un-sua@UN-SUA:~ $`.

## 3. Identificar los discos antes de modificar el SSD

```sh
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL
```

En esta instalación se observó:

| Dispositivo | Función antes de copiar |
| --- | --- |
| `mmcblk0`, 14,6 GiB | microSD desde la que se ejecuta el sistema |
| `mmcblk0p1`, 512 MiB, FAT32 | Montada en `/boot/firmware` |
| `mmcblk0p2`, 14,1 GiB, ext4 | Montada en `/` |
| `nvme0n1`, 232,9 GiB | SSD ADATA SWORDFISH detectado por la Pi |
| Particiones originales del SSD | Cuatro particiones, con NTFS/FAT y una etiqueta de recuperación; podían contener datos previos |

**Se autorizó expresamente borrar todo el SSD ADATA antes de continuar.**
El destino del procedimiento siguiente es el disco completo `nvme0n1`, no una
partición ni la microSD. En otro equipo se deben verificar los nombres de nuevo.

## 4. Copiar el sistema configurado al NVMe

Se utilizó [rpi-clone, mantenido por Jeff Geerling](https://github.com/geerlingguy/rpi-clone),
una herramienta de terceros para clonar un sistema Raspberry Pi OS en ejecución.
No se utilizó una copia directa con `dd` del sistema raíz montado.
La revisión fijada reproduce la utilizada aquí:

```sh
sudo apt update
sudo apt install -y git rsync parted dosfstools fdisk

git clone https://github.com/geerlingguy/rpi-clone.git
git -C rpi-clone checkout e640eff1caa29e70bb3beaea21afb36ad6311313

sudo install -m 755 rpi-clone/rpi-clone rpi-clone/rpi-clone-setup /usr/local/sbin/
```

El aviso Git `detached HEAD` es esperado al seleccionar una revisión concreta.
No es un error ni requiere crear una rama para usar la herramienta.

**El comando siguiente destruye las particiones y datos del SSD de destino.**
Ejecutarlo solo después de comprobar que `/` está en `mmcblk0p2` y que el destino
`nvme0n1` es el SSD que se desea borrar. La copia inicial se hizo antes de desplegar
UN-SUA y sus servicios en la Pi.

```sh
sudo rpi-clone -f nvme0n1
```

Revisar el resumen antes de confirmar:

```text
Booted disk: mmcblk0 15.6GB    Destination disk: nvme0n1 250.1GB
```

- Responder `yes` a la inicialización del destino una vez comprobados ambos discos.
- Dejar vacía la etiqueta opcional del sistema de archivos pulsando Enter.
- Esperar la creación de particiones y la sincronización de archivos.
- Cuando lo solicite al final, pulsar Enter para desmontar las particiones clonadas.

El registro confirmó:

```text
Resizing destination disk last partition ...
  Resize success.
...
Editing /mnt/clone/boot/firmware/cmdline.txt PARTUUID to use <nuevo-ID>
Editing /mnt/clone/etc/fstab PARTUUID to use <nuevo-ID>
...
Done with clone to /dev/nvme0n1
...
unmounting /mnt/clone/boot/firmware
unmounting /mnt/clone
```

La copia tardó **2 minutos y 18 segundos** en esta ejecución; no es una estimación
para otras instalaciones. `rpi-clone` creó FAT32 para el arranque y ext4 para la
raíz, amplió la última partición y ajustó `cmdline.txt` y `fstab` para usar el
PARTUUID del SSD. El identificador concreto cambia en cada inicialización.

## 5. Priorizar el arranque desde NVMe

En la **Raspberry**, ejecutar:

```sh
sudo raspi-config
```

Seleccionar con las flechas y Enter:

1. **Advanced Options**.
2. **Boot Order**.
3. **NVMe/USB Boot**.
4. **OK → Finish**.

Aceptar el reinicio si lo ofrece. En caso contrario:

```sh
sudo reboot
```

Mantener la microSD insertada durante este primer reinicio, para permitir aplicar
la configuración de arranque y conservar una vía de recuperación.
La sesión SSH se cerrará durante el reinicio.

## 6. Verificar que se ejecuta completamente desde el SSD

Tras esperar uno o dos minutos, volver a conectar desde el **Mac**:

```sh
ssh un-sua@un-sua.local
```

Dentro de la **Raspberry**:

```sh
findmnt -no SOURCE /
findmnt -no SOURCE /boot/firmware
df -h /
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL
```

**Resultados confirmados por la salida del usuario el 24 de octubre de 2026:**

```text
$ findmnt -no SOURCE /
/dev/nvme0n1p2
$ findmnt -no SOURCE /boot/firmware
/dev/nvme0n1p1
$ df -h /
Filesystem      Size  Used Avail Use% Mounted on
/dev/nvme0n1p2  228G  4.0G  213G   2% /
```

La raíz y la partición de arranque se encuentran en el SSD. La migración y el
arranque desde NVMe quedan verificados. La prueba física retirando la microSD
no se ha confirmado todavía.

Si `/` continúa en `/dev/mmcblk0p2`, el arranque sigue ocurriendo desde la microSD.
Si raíz y arranque proceden de discos distintos, tampoco considerar completada la
migración. No volver a ejecutar `rpi-clone -f` para resolver un problema de arranque:
ese comando reinicializa el SSD.

Para investigar un fallo de arranque, recoger desde la microSD:

```sh
sudo rpi-eeprom-config
sudo rpi-eeprom-update
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS,MODEL
```

En adaptadores que no implementan detección HAT+, la documentación oficial indica
que puede ser necesario `PCIE_PROBE=1` en la configuración EEPROM. Revisar la salida
antes de cambiarla. No se ha confirmado ni añadido ese ajuste en esta sesión.
No se forzó PCIe Gen 3: la detección del SSD ya funcionó y se prioriza estabilidad.

Una vez confirmado el arranque desde SSD, se puede apagar con `sudo poweroff`,
esperar el apagado, desconectar la alimentación y retirar la microSD para guardarla
como respaldo. Después de encender sin ella, repetir las comprobaciones de montaje.
Esta prueba sin microSD también queda pendiente.

## 7. Trabajo posterior para UN-SUA

- Instalar las dependencias y el proyecto en la Raspberry; no copiar el entorno
  virtual del Mac. Comprobar paquetes ARM64 y ejecutar las pruebas.
- Configurar servicios de adquisición y panel, reinicio automático y copias de SQLite.
- Validar el consumo de memoria en los 2 GB disponibles.
- La captura SAJ usa el adaptador USB–RS485 local. Ver docs/saj.md.

## Referencias

- [Freenove V2: montaje y preparación de NVMe](https://docs.freenove.com/projects/fnk0098/en/latest/fnk0098/codes/V2/Flashing_OS_to_NVME_SSD.html).
- [Raspberry Pi Imager](https://www.raspberrypi.com/software/).
- [Raspberry Pi OS y variantes Lite](https://www.raspberrypi.com/software/operating-systems/).
- [Arranque NVMe y prioridad de arranque](https://www.raspberrypi.com/documentation/accessories/m2-hat-plus.html).
- [Configuración PCIe y EEPROM](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html).
- [rpi-clone: código de la revisión utilizada](https://github.com/geerlingguy/rpi-clone/tree/e640eff1caa29e70bb3beaea21afb36ad6311313).
