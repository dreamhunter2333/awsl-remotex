FROM debian:trixie-slim

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        dbus-x11 fonts-dejavu-core iproute2 netcat-openbsd openssh-server pipewire pipewire-bin \
        pipewire-module-xrdp python3 python3-tk wireplumber x11vnc xauth xclip xfwm4 xorgxrdp xrdp xterm xvfb \
    && useradd -m -s /bin/bash fixture \
    && echo 'fixture:fixture-password' | chpasswd \
    && adduser xrdp ssl-cert \
    && rm -rf /var/lib/apt/lists/*

COPY start.sh /usr/local/bin/start-desktop
COPY rdp-session.sh /etc/xrdp/startwm.sh
COPY fixture.py pointer.py pointer-session.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/start-desktop
ENTRYPOINT ["/usr/local/bin/start-desktop"]
