#!/bin/bash
# Vigía del Wi-Fi de UN-SUA. Lo corre unsua-wifi-vigia.timer cada minuto, como root.
#
# Si la Raspberry deja de alcanzar el router 3 minutos seguidos (el Wi-Fi sigue
# «conectado» pero no pasa tráfico, como el 26 de noviembre y el 2 de diciembre
# de 2026), apaga y enciende el Wi-Fi. Si tras 3 intentos sigue sin red, reinicia
# la Raspberry, como mucho una vez cada 6 horas. Solo prueba el router de la red
# local: una caída de internet no lo activa.
set -u
IFACE=${UNSUA_VIGIA_IFACE:-wlan0}
RUN=${UNSUA_VIGIA_RUN:-/run/unsua-wifi-vigia}
LIB=${UNSUA_VIGIA_LIB:-/var/lib/unsua-wifi-vigia}
FALLOS_MAX=3
INTENTOS_MAX=3
ENTRE_REINICIOS=$((6 * 3600))

mkdir -p "$RUN" "$LIB"
leer() { cat "$1" 2>/dev/null || echo 0; }

router=$(ip -4 route show default dev "$IFACE" 2>/dev/null | awk '{print $3; exit}')
if [ -n "$router" ] && ping -c 3 -W 2 -I "$IFACE" "$router" >/dev/null 2>&1; then
  [ "$(leer "$RUN/intentos")" != 0 ] && echo "Wi-Fi recuperado"
  echo 0 > "$RUN/fallos"
  echo 0 > "$RUN/intentos"
  exit 0
fi

fallos=$(( $(leer "$RUN/fallos") + 1 ))
echo "$fallos" > "$RUN/fallos"
echo "Sin respuesta del router ${router:-(sin ruta)} ($fallos/$FALLOS_MAX)"
[ "$fallos" -lt "$FALLOS_MAX" ] && exit 0
echo 0 > "$RUN/fallos"

intentos=$(( $(leer "$RUN/intentos") + 1 ))
echo "$intentos" > "$RUN/intentos"
if [ "$intentos" -le "$INTENTOS_MAX" ]; then
  echo "Reiniciando el Wi-Fi ($intentos/$INTENTOS_MAX)"
  nmcli radio wifi off
  sleep 3
  nmcli radio wifi on
  sleep 10
  iw dev "$IFACE" set power_save off 2>/dev/null
  exit 0
fi

echo 0 > "$RUN/intentos"
ahora=$(date +%s)
ultimo=$(leer "$LIB/ultimo-reinicio")
if [ $(( ahora - ultimo )) -lt "$ENTRE_REINICIOS" ]; then
  echo "Sigue sin red, pero ya se reinició hace menos de 6 horas: se vuelve a probar el Wi-Fi"
  exit 0
fi
echo "$ahora" > "$LIB/ultimo-reinicio"
echo "El Wi-Fi no se recuperó con 3 intentos: reiniciando la Raspberry"
systemctl reboot
