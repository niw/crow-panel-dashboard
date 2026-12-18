# Agent

Each custom widget has an agent, which writes it as the user edits it: Claude Code or Codex, as the user chooses, which
the browser remembers for the widget. Each widget has a conversation with each agent. The agent changes the widget's
saved script, runs `check-widget` to draw it in every size of slot and list its problems, and saves the script to the
widget when its turn ends and the check passes.

`agent/` has the agent's Linux image and its server.

## Build the Linux image

The agent needs its Linux image, which the server serves. Build it once, and again to update the agents:

```sh
agent/linux/build.sh            # Into agent/linux/build/linux.erofs. CLAUDE_CODE_VERSION and CODEX_VERSION pick them.
agent/linux/upload.sh --local   # To the R2 bucket of npm run dev:cf
agent/linux/upload.sh           # To the deployed R2 bucket
```

The Node.js servers serve `agent/linux/build/linux.erofs` straight from the file, or the one that `AGENT_LINUX_IMAGE`
names. On Cloudflare, `upload.sh` uploads it to the R2 bucket `crow-panel-agent-linux` ([Cloudflare](cloudflare.md)).

The image is a slim Debian with Node.js, ripgrep, curl, and Python 3 with pip and venv, the agent server, Claude Code,
and Codex. Codex runs without its own sandbox, which needs bubblewrap, as Claude Code runs without asking, since the
Linux holds nothing but the widget. `agent/linux/build.sh` builds it in unkernel's Debian in Node, so it needs neither
Docker nor an aarch64 machine, and compresses it with zstd, which is the only compression that unkernel's kernel reads.
It builds erofs-utils with zstd the first time, which needs autoconf, automake, libtool, pkg-config, and zstd, such as
from Homebrew.

## Sign in

Each agent uses the user's own account: Claude Code a Claude account, and Codex a ChatGPT account. Sign in from
Settings, in a terminal of the Linux: `/login` in `claude`, or `codex login --device-auth`. Only the browser keeps the
credentials, in its IndexedDB, so each browser signs in by itself. The page that runs the agent gives them to the agent
server, and keeps the ones that the agent refreshed.

In **Edit → Agent**, switch between signed-in agents when neither is working. Each keeps its own conversation
and model. For a new Codex conversation, choose a model such as GPT-6.3 Astra before sending the first message.
The list comes from `codex debug models` in the agent's Linux image.

## How it works

- The agent runs in the page: unkernel, a Linux kernel compiled to WebAssembly, boots the agent's image in a Web Worker,
  and the agent server runs the agent in it: Claude Code in one Agent SDK session, or Codex with one `codex exec --json`
  for each message, which resumes the thread of the one before. The image is an erofs file system, which the server
  serves at `/api/agent/linux/<version>` and the Linux reads with Range requests, only the parts it needs. The Linux
  reaches the Internet through the server's Wisp relay at `/api/agent/wisp/`, which opens its TCP connections. The
  browser needs JSPI, such as Chrome 137 or later.
- The page serves `check-widget` as a command of the Linux, and draws the widget with the web app's own Lua renderer,
  since Node.js on the guest's emulated CPU takes seconds to do the same. The agent server runs it with `--json` to
  check the widget at the end of a turn.
- The server keeps each widget's conversation, in the SQLite file, or in a Durable Object on Cloudflare. The page
  talks to it over a WebSocket. When the agent sleeps, the server has the page start the agent server as the page
  opens, or as it sends a message, and then passes its requests to the agent server and its events back through that
  page.
- You can leave Edit while the agent works. Keep the browser tab that runs it open. Click the agent above Settings
  in the sidebar to return to the widget's Agent tab, check progress, send another message, or stop it. Tabs of the same
  site in this browser share one running agent. You can start another after the current turn finishes.
  Once the editor is closed and the turn is saved, the agent sleeps. Closing or reloading the tab interrupts
  the current turn. The next session resumes from the saved transcript.
- Start over forgets the conversation. Deleting the widget removes its agent.

`agent/server/workspace/AGENTS.md` tells the agent how to write widgets, and `CLAUDE.md` beside it imports it for
Claude Code.
