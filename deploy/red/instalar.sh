#!/bin/bash
# Instala en la Raspberry el Wi-Fi sin ahorro de energía y el vigía del Wi-Fi.
# Uso, desde ~/UN-SUA:  sudo bash deploy/red/instalar.sh
# No desconecta la red. Deshacer: sudo bash deploy/red/instalar.sh --quitar
set -eu
[ "$(id -u)" = 0 ] || { echo "Ejecuta con sudo"; exit 1; }
cd "$(dirname "$0")"
IFACE=wlan0

if [ "${1:-}" = "--quitar" ]; then
  systemctl disable --now unsua-wifi-vigia.timer 2>/dev/null || true
  rm -f /etc/systemd/system/unsua-wifi-vigia.service /etc/systemd/system/unsua-wifi-vigia.timer \
        /usr/local/sbin/unsua-wifi-vigia /etc/NetworkManager/conf.d/unsua-wifi-sin-ahorro.conf
  systemctl daemon-reload
  nmcli general reload conf
  echo "Quitado. El ahorro de energía vuelve con la próxima reconexión del Wi-Fi."
  exit 0
fi

install -m 0644 wifi-sin-ahorro.conf /etc/NetworkManager/conf.d/unsua-wifi-sin-ahorro.conf
nmcli general reload conf
iw dev "$IFACE" set power_save off

install -m 0755 unsua-wifi-vigia.sh /usr/local/sbin/unsua-wifi-vigia
install -m 0644 unsua-wifi-vigia.service unsua-wifi-vigia.timer /etc/systemd/system/
install -d -m 0755 /var/lib/unsua-wifi-vigia
systemctl daemon-reload
systemctl enable --now unsua-wifi-vigia.timer

echo
iw dev "$IFACE" get power_save
systemctl is-active unsua-wifi-vigia.timer
echo "Listo. Registro del vigía: journalctl -u unsua-wifi-vigia"
