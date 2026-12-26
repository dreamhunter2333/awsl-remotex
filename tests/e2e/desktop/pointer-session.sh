#!/bin/sh
set -eu

xfwm4 --compositor=off &
exec python3 /usr/local/bin/pointer.py "$1"
