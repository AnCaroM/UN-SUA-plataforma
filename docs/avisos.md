# Avisos de desconexión

`unsua/avisos.py` corre en la Raspberry como el servicio `unsua-avisos`. Cada minuto revisa las últimas 6 horas de lecturas y envía un mensaje cuando empieza y cuando termina una desconexión. Lo envía por WhatsApp (CallMeBot) o, si la persona no tiene WhatsApp configurado o el envío falla, por correo.

## Qué avisa

| Situación | Cuándo | Base |
|---|---|---|
| Sin lecturas | Ni el inversor ni el vatímetro guardan datos durante 10 minutos o más. Dice la causa: recolector detenido o sin red, SEC-C sin conexión o equipos que no responden | Regla `sin_datos` del detector (docs/anomalias.md) |
| El inversor no responde | De 08:00 a 16:00, 15 minutos o más sin lecturas del inversor mientras el vatímetro sí lee. De noche el inversor se apaga y no se avisa | Propia de los avisos |
| Falla del inversor | Estado 3 o código de falla, sin las breves de arranque | Regla `falla_inversor` |
| Tensión en nivel de desconexión | Por debajo de 102 V o por encima de 138 V más de 1 minuto: el inversor debe desconectarse | Regla `tension_red`, solo la parte grave |
| Corriente residual | 30 mA o más: el inversor se desconecta | Regla `corriente_residual` |

Cada situación da un aviso al empezar (⚠️) y otro al terminar (✅) con su duración. Si empezó y terminó entre dos revisiones, o mientras no había internet, llega un solo mensaje con el resumen. Las fallas, la tensión y la corriente residual se avisan al empezar solo si ya duran 5 minutos; las más breves (por ejemplo, desconexiones de 1 a 3 minutos por tensión baja) llegan en un solo mensaje cuando terminan. Si el inversor reporta la falla, la tensión baja de esos minutos va en el mismo mensaje. Al arrancar el servicio no se avisa lo que terminó hace más de 30 minutos.

Con los datos del 2 al 9 de diciembre de 2026 habrían sido 14 mensajes en 7 días: dos cortes largos del SEC-C (aviso y regreso de cada uno) y diez por fallas del inversor por tensión baja.

Lo que no se pudo enviar se reintenta cada minuto durante 24 horas; si sale tarde, el mensaje dice a qué hora era. Hay un tope de 12 mensajes nuevos por hora.

### Raspberry apagada o sin internet

En ese caso la Raspberry no puede avisar. Lo cubre la alerta **Tunnel Health Alert** de Cloudflare, que envía un correo cuando el túnel `unsua-rpi` deja de estar sano. Se configura en Cloudflare › *Notifications* › *Add* › *Tunnel Health Alert*, con el túnel `unsua-rpi` y los correos de los destinatarios. Cuando la Raspberry vuelve, llega por WhatsApp el resumen del corte (como «Sin lecturas»).

## Configuración

`data/avisos.json`, modo 600 (tiene claves):

```json
{
  "destinatarios": [
    {"nombre": "Andrés", "correo": "persona@correo", "whatsapp": "+573001234567", "callmebot": "123456"},
    {"nombre": "Carlos", "correo": "otra@correo"}
  ],
  "correo": {
    "servidor": "smtp.gmail.com", "puerto": 587,
    "usuario": "cuenta@gmail.com", "clave": "contraseña de aplicación",
    "remitente": "UN-SUA <cuenta@gmail.com>"
  }
}
```

- **WhatsApp (CallMeBot)**: cada persona agrega a sus contactos el número del bot que aparece en [callmebot.com](https://www.callmebot.com/blog/free-api-whatsapp-messages/) y le envía por WhatsApp `I allow callmebot to send me messages`. Cuando el bot está lleno la página no muestra el número; hay que volver a mirar en unos días. El bot responde con su clave (`apikey`). Si no llega en 2 minutos, se intenta de nuevo al otro día. Es gratis, solo para uso personal, y cada clave sirve únicamente para enviarle mensajes a ese número. CallMeBot ve el texto del aviso, que solo lleva el estado de la planta.
- **Correo**: una cuenta que envía, por ejemplo de Gmail con verificación en dos pasos y una [contraseña de aplicación](https://myaccount.google.com/apppasswords). Sin el bloque `correo`, solo se usa WhatsApp.

## Instalación y prueba

```bash
cd ~/UN-SUA
scripts/install-avisos-service.sh                  # una vez; pide sudo
.venv/bin/python -m unsua.avisos --probar          # mensaje de prueba a cada persona
.venv/bin/python -m unsua.avisos --estado          # qué se detecta ahora, sin enviar
journalctl -u unsua-avisos -f                      # envíos fallidos y avisos descartados
```

Después de cambiar `data/avisos.json`: `sudo systemctl restart unsua-avisos`. Para actualizar el código, `git merge --ff-only origin/main` y reiniciar el servicio.

El estado (qué se avisó y la cola de mensajes) está en `data/avisos.sqlite3`.

## Pruebas

```bash
UNSUA_SAJ_CONFIG=/nonexistent .venv/bin/python -m pytest -q tests/test_avisos.py
```

Base sintética y envíos falsos: sin red.
