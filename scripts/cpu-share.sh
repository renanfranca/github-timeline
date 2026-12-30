#!/usr/bin/env bash
if [[ -z "${CPU_SHARE_GROUP:-}" ]]; then
    export CPU_SHARE_GROUP=1
    if systemd-run --user --scope --quiet -p CPUWeight=100 --unit="cpu-share-probe-$$-$RANDOM" true 2>/dev/null; then
        exec systemd-run --user --scope --quiet -p CPUWeight=100 --unit="cpu-share-$$-$RANDOM" -- "$0" "$@"
    fi
    echo "running without its own CPU group" >&2
fi
exec "$@"
