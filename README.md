# opencode-rewind-v2

Git-free checkpoints and rollback for **OpenCode V2**.

Before every ordinary prompt, the plugin snapshots your project. Later you can restore any
checkpoint with `/rewind` — useful when the agent broke something you have not committed yet.

> Why this exists: the community plugin `@nameused/opencode-rewind` targets the V1 plugin API
> (`@opencode-ai/plugin`) and does not load on OpenCode 2.x. This is a rewrite for the V2 plugin
> API (`@opencode/plugin`, `Plugin.define` + `setup(ctx)`), keeping the same idea: prompt-based,
> git-free snapshots.

## Features

| Feature | Description |
| --- | --- |
| Automatic checkpoints | Snapshot the whole project before each ordinary prompt (`/` commands are skipped) |
| `/rewind` command | List checkpoints, pick one interactively, restore it |
| `rewind_list` tool | Let the model list recent checkpoints |
| `rewind_restore` tool | Restore a checkpoint by number |
| Undo the undo | A `pre-restore` snapshot is taken automatically before every restore |
| No Git required | Plain file copies; works outside a repository |

## Install

### Project-local (simplest)

Copy this repository into your project:

```text
<project>/
└── .opencode/
    └── plugins/
        └── rewind/
            ├── package.json
            └── src/index.ts
```

Reload with `/reload` (or restart OpenCode). Typing `/` should now list `rewind`.

### Global

```text
~/.config/opencode/plugins/rewind/
```

Or reference it explicitly in `~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./plugins/rewind"]
}
```

### From npm

```jsonc
{
  "plugins": ["opencode-rewind-v2"]
}
```

## Usage

```text
/rewind

# or just ask the model:
list checkpoints
restore checkpoint 2
```

A checkpoint represents the project state **before** that prompt was submitted, so restoring it
reverts that turn and everything after it.

## Storage

```text
<project>/.opencode/rewind/
├── history.json          # checkpoint index
└── snapshots/<id>/       # full file copies
```

Delete `.opencode/rewind/` to wipe all history.

## Limits

- Covers only the **project directory**. Desktop, other drives, and system settings are not captured.
- Restores **files only**; conversation history is untouched (use the built-in `/undo` for that).
- Skips `.git` `node_modules` `.opencode` `dist` `build` `.next` `coverage` `tmp` `logs`, etc.
- Skips individual files larger than 50 MB.
- Skips the snapshot when a project exceeds 5000 files (records a note instead of slowing the editor).
- Keeps the 20 most recent checkpoints; older ones are deleted automatically.
- Restoring deletes files created after the chosen checkpoint. That is intended — confirm before restoring.

## Safety notes

- Every restore creates a `pre-restore-*` checkpoint, so a mistake can be undone.
- Snapshots contain full copies of project files and **may include sensitive data**. Do not commit
  `.opencode/rewind/` to a public repository.
- For large repositories, consider snapshotting less often.

## Development

Single-file TypeScript, no build step:

```text
src/index.ts
```

It relies on the `@opencode/plugin` runtime provided by OpenCode. Reload configuration to apply changes.

## License

MIT
