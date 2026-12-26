#!/bin/sh
set -eu

mkdir -p /run/sshd /run/xrdp
ssh-keygen -A
x11vnc -storepasswd fixture /run/vnc-password
/usr/sbin/sshd -D -e -o PasswordAuthentication=yes &
/usr/sbin/xrdp-sesman --nodaemon &
/usr/sbin/xrdp --nodaemon &
tail -F /var/log/xrdp.log /var/log/xrdp-sesman.log &
size=1280x900
if [ "${CONTROL_POINTER_TEST:-}" = 1 ]; then
    size=960x600
    cat > /etc/xrdp/startwm.sh <<'EOF'
#!/bin/sh
exec dbus-run-session -- sh -c '
    xfwm4 --compositor=off &
    exec python3 /usr/local/bin/pointer.py rdp
'
EOF
fi
Xvfb :99 -screen 0 "${size}x24" -ac &
until nc -zU /tmp/.X11-unix/X99; do sleep 0.1; done
if [ "${CONTROL_POINTER_TEST:-}" = 1 ]; then
    runuser -u fixture -- env DISPLAY=:99 python3 /usr/local/bin/pointer.py vnc &
else
    runuser -u fixture -- env DISPLAY=:99 xterm -title "RemoteX VNC fixture" &
fi
python3 /usr/local/bin/fixture.py &
export X11VNC_AVOID_WINDOWS=never
exec x11vnc -display :99 -rfbauth /run/vnc-password -forever -shared -noxdamage -noprimary -nosetprimary
