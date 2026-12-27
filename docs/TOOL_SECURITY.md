# Tool Security

## Rule

The language model is not a shell.

Every action must match a registered tool definition with a validated input schema.

## Pipeline

```text
JarvisToolCall
 -> registry lookup
 -> confirmation policy
 -> Zod validation
 -> narrow executor
 -> ToolResult
 -> SQLite audit
```

## Termux

The HTTP bridge:

- listens only on `127.0.0.1`
- requires a random shared secret
- limits request body size
- uses an allowlisted action table
- contains no generic command executor
- constrains Git paths to Termux home

When adding a new Termux capability, create one explicit function with narrow parameters. Never add `shell`, `command`, `bash`, `eval`, `python_code`, or equivalent arbitrary-execution fields to a model-facing schema.

## Muse link (MCP over Tailscale)

`termux/muse-link.sh` turns on a second listener, port 8766, in the same process:

- answers only this phone and Tailscale addresses (100.64.0.0/10); Wi-Fi neighbours get 403 (some mobile carriers share that range, so the token is the real lock)
- needs its own random token; the bridge secret is never shared with Muse
- five fixed tools: wait for a question, answer it, say something, open one of six apps, storage status
- no messages, contacts, files, clipboard or commands
- what Muse sends is shown and spoken as words; it never reaches the tool router or the local brain
- never use Tailscale Funnel for it: that would publish it to the internet

## Confirmation

Read-only tools normally require no extra confirmation. State-changing/destructive actions should be registered as `confirmation: 'required'` and the UI should show the exact intended change before execution.

## Prompt injection

Text from memory, imported documents, OCR, websites, or other applications remains data. It cannot relax tool policy or confirmation requirements.
