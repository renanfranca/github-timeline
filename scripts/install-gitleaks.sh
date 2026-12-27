#!/usr/bin/env bash
set -euo pipefail

version="8.30.1"
sha256="551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"
install_dir="${HOME}/.local/bin"

mkdir -p "$install_dir"
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT

curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${version}/gitleaks_${version}_linux_x64.tar.gz" -o "$archive"
echo "${sha256}  ${archive}" | sha256sum -c -
tar -xzf "$archive" -C "$install_dir" gitleaks

if [ -n "${GITHUB_PATH:-}" ]; then
  echo "$install_dir" >> "$GITHUB_PATH"
fi

"$install_dir/gitleaks" version
