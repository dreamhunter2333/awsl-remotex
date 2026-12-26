#!/bin/sh
set -eu

mkdir -p /run/sshd /run/xrdp
install -d -m 1777 /tmp/.X11-unix
ssh-keygen -A
x11vnc -storepasswd fixture /run/vnc-password
/usr/sbin/sshd -D -e -o PasswordAuthentication=yes &
size=1280x900
if [ "${CONTROL_POINTER_TEST:-}" = 1 ]; then
    size=960x600
    # Keep individual wheel events observable in the pointer fixture.
    set -- -noscr
    cat > /etc/xrdp/startwm.sh <<'EOF'
#!/bin/sh
exec dbus-run-session -- sh /usr/local/bin/pointer-session.sh rdp
EOF
else
    # Skip GFX negotiation so web connection probes reach PAM before the sync deadline.
    sed -i 's/^max_bpp=32$/max_bpp=24/' /etc/xrdp/xrdp.ini
fi
/usr/sbin/xrdp-sesman --nodaemon &
/usr/sbin/xrdp --nodaemon &
tail -F /var/log/xrdp.log /var/log/xrdp-sesman.log &
Xvfb :99 -screen 0 "${size}x24" -ac &
until nc -zU /tmp/.X11-unix/X99; do sleep 0.1; done
if [ "${CONTROL_POINTER_TEST:-}" = 1 ]; then
    runuser -u fixture -- env DISPLAY=:99 dbus-run-session -- sh /usr/local/bin/pointer-session.sh vnc &
else
    runuser -u fixture -- env DISPLAY=:99 xterm -title "RemoteX VNC fixture" &
fi
python3 /usr/local/bin/fixture.py &
export X11VNC_AVOID_WINDOWS=never
exec x11vnc "$@" -display :99 -rfbauth /run/vnc-password -forever -shared -noxdamage -noprimary -nosetprimary
