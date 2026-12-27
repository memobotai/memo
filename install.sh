#!/bin/sh
set -eu

MEMO_ROOT="${HOME}/.memo"
MEMO_APP="${MEMO_ROOT}/app"
MEMO_BIN="${MEMO_ROOT}/bin"
REPOSITORY="https://github.com/memobotai/memo.git"
MEMO_RELEASES_URL="${MEMO_RELEASES_URL:-https://github.com/memobotai/memo/releases/latest/download}"

case "$(uname -s)" in
  Linux) MEMO_PLATFORM="linux" ;;
  Darwin) MEMO_PLATFORM="darwin" ;;
  *) echo "Memo does not support this operating system: $(uname -s)." >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64|amd64) MEMO_ARCH="x64" ;;
  arm64|aarch64) MEMO_ARCH="arm64" ;;
  *) echo "Memo does not support this architecture: $(uname -m)." >&2; exit 1 ;;
esac
MEMO_DESKTOP_BUNDLE="Memo-${MEMO_PLATFORM}-${MEMO_ARCH}"
if [ "${MEMO_PLATFORM}" = "darwin" ]; then
  MEMO_DESKTOP_ASSET="memo-desktop-${MEMO_PLATFORM}-${MEMO_ARCH}.zip"
else
  MEMO_DESKTOP_ASSET="memo-desktop-${MEMO_PLATFORM}-${MEMO_ARCH}.tar.gz"
fi

command -v git >/dev/null 2>&1 || { echo "Git is required. Install Git and retry." >&2; exit 1; }

run_privileged() {
  if [ "$(id -u)" -eq 0 ]; then "$@"
  elif command -v sudo >/dev/null 2>&1; then sudo "$@"
  else echo "Administrator access is required to install PortAudio." >&2; exit 1
  fi
}

install_audio_dependencies() {
  case "$(uname -s)" in
    Linux)
      if command -v pkg-config >/dev/null 2>&1 && pkg-config --exists portaudio-2.0; then return; fi
      if command -v apt-get >/dev/null 2>&1; then
        run_privileged apt-get update
        run_privileged apt-get install -y portaudio19-dev
      elif command -v dnf >/dev/null 2>&1; then run_privileged dnf install -y portaudio-devel
      elif command -v pacman >/dev/null 2>&1; then run_privileged pacman -S --needed --noconfirm portaudio
      else echo "Install the PortAudio development package for your distribution, then retry." >&2; exit 1
      fi
      ;;
    Darwin)
      command -v brew >/dev/null 2>&1 || {
        echo "Homebrew is required to install PortAudio. Install it from https://brew.sh and retry." >&2; exit 1
      }
      brew list portaudio >/dev/null 2>&1 || brew install portaudio
      ;;
  esac
}

if ! command -v uv >/dev/null 2>&1; then
  echo "Installing uv..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  PATH="${HOME}/.local/bin:${PATH}"
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "Installing pnpm..."
  curl -fsSL https://get.pnpm.io/install.sh | sh -
  export PNPM_HOME="${HOME}/.local/share/pnpm"
  PATH="${PNPM_HOME}:${PATH}"
fi

install_audio_dependencies
mkdir -p "${MEMO_ROOT}" "${MEMO_BIN}"

echo "Downloading Memo desktop..."
MEMO_DESKTOP_ARCHIVE="$(mktemp "${TMPDIR:-/tmp}/memo-desktop.XXXXXX")"
trap 'rm -f "${MEMO_DESKTOP_ARCHIVE}"' EXIT
if ! curl -fsSL "${MEMO_RELEASES_URL}/${MEMO_DESKTOP_ASSET}" -o "${MEMO_DESKTOP_ARCHIVE}"; then
  echo "Could not download the Memo desktop app from GitHub." >&2
  exit 1
fi
rm -rf "${MEMO_BIN}/${MEMO_DESKTOP_BUNDLE}"
if [ "${MEMO_PLATFORM}" = "darwin" ]; then
  unzip -o -q "${MEMO_DESKTOP_ARCHIVE}" -d "${MEMO_BIN}"
else
  tar -xzf "${MEMO_DESKTOP_ARCHIVE}" -C "${MEMO_BIN}"
fi
if [ ! -d "${MEMO_BIN}/${MEMO_DESKTOP_BUNDLE}" ]; then
  echo "The Memo desktop download did not contain ${MEMO_DESKTOP_BUNDLE}." >&2
  exit 1
fi

if [ -d "${MEMO_APP}/.git" ]; then
  git -C "${MEMO_APP}" fetch --tags origin
  git -C "${MEMO_APP}" pull --ff-only
elif [ -e "${MEMO_APP}" ]; then
  echo "${MEMO_APP} exists but is not a Git checkout. Move it aside and retry." >&2
  exit 1
else
  git clone "${REPOSITORY}" "${MEMO_APP}"
fi

cd "${MEMO_APP}"
uv sync --locked
pnpm install --frozen-lockfile
# Build TUI and sandbox dependencies
cd apps/tui
pnpm install --frozen-lockfile
cd ../sandbox
pnpm install --frozen-lockfile
cd ../..

cat > "${MEMO_BIN}/memo" <<EOF
#!/bin/sh
MEMO_APP="${MEMO_APP}"
if [ "\${1:-}" = "desktop" ]; then
  shift
  exec node "\${MEMO_APP}/scripts/launch-desktop.mjs" "\$@"
fi
cd "\${MEMO_APP}"
exec uv run memo "\$@"
EOF
chmod +x "${MEMO_BIN}/memo"

SERVICE_CHOICE="${MEMO_ENABLE_GATEWAY_SERVICE:-}"
if [ -z "${SERVICE_CHOICE}" ]; then
  printf "Start the Memo gateway automatically when you sign in? [y/N] "
  if [ -r /dev/tty ]; then
    read -r SERVICE_CHOICE </dev/tty || SERVICE_CHOICE=""
  else
    SERVICE_CHOICE=""
    printf "\n"
  fi
fi
case "${SERVICE_CHOICE}" in
  1|[Yy]|[Yy][Ee][Ss])
    uv run memo gateway service enable
    ;;
  *)
    echo "Gateway auto-start was not enabled. Run 'memo gateway service enable' later."
    ;;
esac

PATH_LINE='export PATH="$HOME/.memo/bin:$PATH"'
add_path_to_profile() {
  profile="$1"
  touch "${profile}"
  grep -Fqx "${PATH_LINE}" "${profile}" || printf '\n%s\n' "${PATH_LINE}" >> "${profile}"
}
add_path_to_profile "${HOME}/.profile"
if [ "$(uname -s)" = "Darwin" ]; then add_path_to_profile "${HOME}/.zprofile"; fi

echo "Memo installed in ${MEMO_APP} and added to PATH."
echo "Open a new terminal and run 'memo'. Run 'memo desktop' to launch the desktop app."
