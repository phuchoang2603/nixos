#!/bin/sh
set -eu

export DISPLAY=:1

Xvnc "$DISPLAY" -geometry 1440x900 -depth 24 -SecurityTypes None -DisableBasicAuth \
    -interface 0.0.0.0 -websocketPort 6080 -httpd /usr/share/kasmvnc/www &
while [ ! -S /tmp/.X11-unix/X1 ]; do sleep 0.2; done

openbox &
socat TCP-LISTEN:9222,fork,reuseaddr TCP:127.0.0.1:9221 &

# NOTE: A phone client resizes the screen to its own size and Kasm never restores it, which would hand the agents a mobile viewport; return to desktop size once nobody is connected.
while sleep 10; do
    if [ -z "$(ss -H -tn state established '( sport = :6080 )')" ] && ! xrandr | grep -q 'current 1440 x 900'; then
        xrandr --newmode desktop 106.50 1440 1528 1672 1904 900 903 909 934 -hsync +vsync 2>/dev/null || true
        xrandr --addmode VNC-0 desktop
        xrandr --output VNC-0 --mode desktop
    fi
done &

rm -f /profile/SingletonLock /profile/SingletonCookie /profile/SingletonSocket

exec google-chrome-stable \
    --user-data-dir=/profile \
    --remote-debugging-port=9221 \
    --no-sandbox \
    --no-first-run \
    --no-default-browser-check \
    --start-maximized \
    about:blank
