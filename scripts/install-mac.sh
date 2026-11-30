#!/bin/sh
# Kept for links that point here: the installer is now scripts/install.sh.
set -eu
script=$(curl -fsSL https://raw.githubusercontent.com/mauriciorossdev/yggdrasilOS/main/scripts/install.sh)
printf '%s\n' "$script" | sh
