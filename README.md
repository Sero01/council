# council

A three-way collaborative coding chat in your terminal: **you + Claude Code + Codex** working on the same codebase, group-chat style.

Both agents run through your locally installed, already-logged-in CLIs — `claude` (Claude Pro/Max) and `codex` (ChatGPT) — no API keys needed.

## Usage

```sh
npm install
npm start [workspace-dir]     # defaults to the current directory
```

Model selection (each agent otherwise uses your CLI's default):

```sh
council ~/some/project --claude-model opus --codex-model gpt-5.1-codex --codex-effort high
```

- `--claude-model` — alias (`sonnet`, `opus`, `haiku`) or full model ID
- `--codex-model` — any model your `codex` login offers
- `--codex-effort` — `minimal`|`low`|`medium`|`high`|`xhigh`
- `--max-hops` — how many agent-to-agent exchanges are allowed before the floor returns to you (default 4; `0` disables cross-talk)

Or link it globally:

```sh
npm link
council ~/some/project
```

## How the chat works

- Your messages go to both agents. Either may answer, or stay silent (they reply `PASS` internally when they have nothing to add).
- Agents see each other's replies and can respond to one another — capped at a few exchanges before the floor returns to you.
- `@claude` or `@codex` targets one agent; the other still sees the message as context.
- Both agents can edit files and run commands in the workspace (**fully auto-approved** — prefer git-tracked directories).

## Commands

| Command | Effect |
| --- | --- |
| `/hop` | Show the agent-to-agent hop cap |
| `/hop <n>` | Set the hop cap (`0` = agents never respond to each other) |
| `/model` | Show current models |
| `/model claude\|codex <name>` | Switch an agent's model mid-session (history survives; applies from its next turn) |
| `/mute claude\|codex` | Agent still sees messages, never responds |
| `/unmute claude\|codex` | Undo mute |
| `/clear` | Clear the screen |
| `/quit` | Exit |

Chat history is appended to `<workspace>/.council/transcript.jsonl`.

## Development

```sh
npm test              # orchestrator unit tests (vitest)
npm run typecheck
npx tsx scripts/smoke.ts <dir> "message"   # live one-round test against real CLIs
```

## Safety note

Claude runs with `bypassPermissions` and Codex with `danger-full-access`: both agents execute commands and edit files without asking. Only point council at workspaces you're comfortable letting agents loose in, ideally under version control.
