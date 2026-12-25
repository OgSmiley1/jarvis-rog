#!/data/data/com.termux/files/usr/bin/bash
# Lets Muse talk to JARVIS on this phone, privately, over Tailscale.
#   bash <(curl -fsSL https://raw.githubusercontent.com/OgSmiley1/jarvis-rog/feat/core-face-freeapis/termux/muse-link.sh)
# Turn it off: bash ~/jarvis-rog/termux/muse-link.sh off
set -euo pipefail
BRANCH="feat/core-face-freeapis"
REPO="$HOME/jarvis-rog"
ENV_FILE="$REPO/termux/.env"

if [ "${1:-}" = "off" ]; then
  [ -f "$ENV_FILE" ] && sed -i '/^JARVIS_MUSE_TOKEN=/d' "$ENV_FILE"
  bash "$REPO/termux/stop.sh"
  bash "$REPO/termux/start.sh"
  echo "Muse link is off. The old Muse token no longer works."
  exit 0
fi

command -v git >/dev/null 2>&1 || pkg install -y git
if [ -d "$REPO/.git" ]; then
  git -C "$REPO" fetch -q origin "$BRANCH"
  git -C "$REPO" checkout -q "$BRANCH" && git -C "$REPO" merge -q --ff-only FETCH_HEAD || {
    echo "FAIL: $REPO has changes of its own, so I left it alone. Send this line to Claude."
    exit 2
  }
else
  git clone -q --depth 1 -b "$BRANCH" https://github.com/OgSmiley1/jarvis-rog.git "$REPO"
fi

if [ ! -f "$ENV_FILE" ] || [ ! -f "$REPO/termux/.venv/bin/activate" ]; then
  bash "$REPO/termux/install.sh"
fi
if ! grep -q '^JARVIS_MUSE_TOKEN=' "$ENV_FILE"; then
  printf 'JARVIS_MUSE_TOKEN=%s\n' "$(python -c 'import secrets; print(secrets.token_hex(32))')" >> "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"
bash "$REPO/termux/stop.sh"
sleep 1
bash "$REPO/termux/start.sh"
sleep 2

SECRET="$(sed -n 's/^JARVIS_IPC_SECRET=//p' "$ENV_FILE" | head -n 1)"
TOKEN="$(sed -n 's/^JARVIS_MUSE_TOKEN=//p' "$ENV_FILE" | head -n 1)"
if ! curl -fsS -m 5 -o /dev/null -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"ping"}' http://127.0.0.1:8766/mcp; then
  echo "FAIL: the Muse link did not start. Send these lines to Claude:"
  tail -n 5 "$REPO/termux/logs/jarvis.log" || true
  exit 3
fi

# The address this phone uses towards Tailscale's own 100.x network. Sends nothing.
IP="$(python - <<'PY'
import ipaddress, socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
try:
    s.connect(("100.100.100.100", 53))
    ip = s.getsockname()[0]
    print(ip if ipaddress.ip_address(ip) in ipaddress.ip_network("100.64.0.0/10") else "")
except OSError:
    print("")
PY
)"
if [ -z "$IP" ]; then
  echo "The link works on this phone, but Tailscale is off. Open Tailscale, connect, and run this again."
  exit 4
fi

cat <<TEXT

OK: the Muse link is running.

1) In JARVIS: Settings > Termux bridge, paste this and tap Save secret:
$SECRET

2) Copy everything between the lines and send it to Muse:
------------------------------------------------------------
Connect to my phone's MCP server over my Tailscale network.
URL: http://$IP:8766/mcp  (streamable HTTP)
Header: Authorization: Bearer $TOKEN
Your computer must be on my Tailscale network first. If it is not, tell me and stop; do not use Funnel or any public tunnel.
Save the token as a secret and never show it. Then:
- call say_to_owner with "Muse is connected."
- keep calling wait_for_question; for each question, reply with answer_question in short plain sentences, in the language I used.
Tell me honestly if you cannot keep running in the background.
------------------------------------------------------------
Give that text only to Muse: whoever has it and is on your Tailscale can use the link.
TEXT
