/**
 * `founderkit-mcp setup --write <host>` / `--remove <host>`: add (or take out) the FounderKit MCP
 * server in one chat app's own config, after showing the exact change as a diff and asking. Only the
 * `founderkit` entry is touched: everything else in the file keeps its bytes (the edit is one splice
 * of the original text, checked afterwards by parsing both versions and comparing everything but
 * that entry). The original is copied to `<file>.founderkit-<time>.bak` first. A file that does not
 * parse is refused and left as it is. Without a terminal to ask in, nothing is written unless
 * `--yes` is given. (Copied and adapted from TripCanvas's `setup --write`, which came from Vibe
 * Atlas's; all three are the same owner's projects.)
 *
 * Where each host keeps its servers, from its own documentation (read 2026-12-21):
 *
 * - Claude Desktop: `claude_desktop_config.json`, top-level `mcpServers` with `command`, `args`,
 *   `env`; in `~/Library/Application Support/Claude/` on macOS, `%APPDATA%\Claude\` on Windows and
 *   `~/.config/Claude/` on Linux (`$XDG_CONFIG_HOME` when set).
 *   https://modelcontextprotocol.io/docs/develop/connect-local-servers
 *   Linux is an official beta (Ubuntu 22.04+, Debian 12+):
 *   https://support.claude.com/en/articles/10065433-install-claude-desktop
 *   It renders MCP Apps views. Restart it after a change.
 * - VS Code: the workspace's `.vscode/mcp.json`, top-level `servers`, entries with
 *   `"type": "stdio"`, `command`, `args`. The file is JSON with comments, which are kept.
 *   https://code.visualstudio.com/docs/copilot/customization/mcp-servers
 *   It renders MCP Apps views.
 * - Claude Code: user scope is `~/.claude.json`, top-level `mcpServers` (`CLAUDE_CONFIG_DIR` moves
 *   it). https://code.claude.com/docs/en/mcp (user scope). When the `claude` CLI is on PATH the
 *   change is made by its own documented command, `claude mcp add-json --scope user <name> <json>`
 *   (and `claude mcp remove --scope user <name>`); it refuses a name that exists, so a stale entry
 *   is removed first. On Windows a `claude.cmd` shim cannot take a JSON argument through cmd.exe
 *   safely, so there the file is edited directly unless `claude.exe` is found.
 * - Codex: `~/.codex/config.toml`, a `[mcp_servers.<name>]` table with `command` and `args`
 *   (`CODEX_HOME` replaces `~/.codex`). https://developers.openai.com/codex/mcp
 * - Cursor: the project's `.cursor/mcp.json`, or `~/.cursor/mcp.json` for every project
 *   (`--global`), top-level `mcpServers`. https://cursor.com/docs/context/mcp
 * - Gemini CLI: `~/.gemini/settings.json`, top-level `mcpServers` (`GEMINI_CLI_HOME` replaces the
 *   home folder); it strips comments when it reads the file, so comments are accepted and kept.
 *   https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md
 * - OpenCode: read in its source, github.com/anomalyco/opencode (formerly sst/opencode) at tag
 *   v2.6.6 (commit bd15a6c), and at v1.1.65 (34ebe81) for 1.x; OpenCode itself was not run here.
 *   `opencode mcp add` picks the first of `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json`
 *   and `.opencode/opencode.jsonc` that exists in the project, else `opencode.json`; `--global` does the
 *   same in the global config folder (packages/cli/src/commands/handlers/mcp/add.ts,
 *   `resolveConfigPath`). That folder is `$OPENCODE_CONFIG_DIR` (packages/util/src/global.ts; 1.x
 *   reads it as one more folder), else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`, on
 *   every platform (packages/util/src/global-roots.ts). Both files are JSONC: comments and trailing
 *   commas are allowed, and kept. The entry is the 1.x form, `"mcp": { "<name>": { "type": "local",
 *   "command": [command, ...args], "enabled": true } }` (packages/core/src/v1/config/mcp.ts), which
 *   1.x reads as it is and 2.x converts (packages/core/src/config/normalize.ts, `normalizeMcp`, and
 *   v1/config/migrate.ts, `migrateMcp`). 2.x's own form, `mcp.servers.<name>` (services/site/src/
 *   docs/content/mcp-servers.mdx), would be read by 1.x as a server named "servers" and refused.
 *   When a file holds both forms under one name, 2.x keeps `mcp.servers.<name>`: that is pointed
 *   out, not edited. As with Cursor, the project file is the default and `--global` writes the
 *   global file; the entry is Cursor's. MCP Apps: OpenCode's terminal does not draw them; 2.x's
 *   desktop app can, behind the experimental `mcp_apps` flag (packages/schema/src/config/flag.ts;
 *   packages/desktop/features/mcp-apps), not tried here.
 * - GitHub Copilot CLI: `$COPILOT_HOME/mcp-config.json`, else `~/.copilot/mcp-config.json`, the servers
 *   under a top-level `mcpServers`, each `{ "type": "local", "command", "args", "tools": ["*"] }`
 *   (docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-mcp-servers, "Editing the
 *   configuration file"; docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference,
 *   "COPILOT_HOME replaces the entire ~/.copilot path"). Checked in the published npm package
 *   `@github/copilot` 1.0.40 (`app.js`, read, never run): the folder is `process.env.COPILOT_HOME`
 *   when set, else `~/.copilot`; a server is `{ command, args, cwd?, env?, timeout?, tools, type?:
 *   "local" | "stdio" }`; its own `mcp_validate` names `mcp-config.json` under that folder. A server
 *   with no `cwd` starts in the folder Copilot runs in, so the entry has no project folder in it. The
 *   file is read as JSON with comments (kept here); a file Copilot creates is private (mode 0600),
 *   and one made here is too. Copilot expands `${NAME}` (and `$NAME`) in the command and arguments:
 *   a path with a `$` in it is refused, not written wrongly. Copilot CLI is a terminal: it draws no
 *   MCP Apps view, so the dashboard views do not draw there; the tools answer in text.
 * - VS Code's project-root `.mcp.json` (`--vscode-file root`, off by default): VS Code's docs mark
 *   `.vscode/mcp.json` deprecated, "removed in February 2027", and list the workspace-root `.mcp.json`
 *   ("Portable configuration": a top-level `mcpServers` object, entries `{ "type": "stdio", "command",
 *   "args", "tools"? }`, `${NAME}` expanded) as the file to use, https://code.visualstudio.com/docs/agents/reference/mcp-configuration
 *   (read 2026-12-21). Its guided setup for the file sits behind the experimental setting
 *   `chat.mcp.workspaceRootConfig.enabled`; an existing file is read either way. Claude Code and
 *   Copilot CLI read that `.mcp.json` too, as plain JSON, so there the entry is the VS Code one (type
 *   stdio, absolute paths), in `mcpServers`, comments refused, and a `$` in the command refused.
 * - Cline, read in github.com/cline/cline at tag v4.1.30 (commit 9989d14, the newest release) and
 *   v3.88.1 (4bb93ee, the last before the SDK rewrite); Cline was not run here. The file is
 *   `cline_mcp_settings.json`, key `mcpServers` (apps/vscode/src/services/mcp/schemas.ts), read with
 *   `JSON.parse`: plain JSON, comments refused. Cline 4.x (the VS Code extension too, its CLI and
 *   JetBrains share one file): `$CLINE_MCP_SETTINGS_PATH`, else `$CLINE_DATA_DIR/settings`, else
 *   `$CLINE_DIR/data/settings`, `$CLINE_DIR` being `~/.cline` (sdk/packages/shared/src/storage/paths.ts,
 *   `resolveMcpSettingsPath`). Cline 3.x: `<globalStorage>/settings/` of the extension
 *   `saoudrizwan.claude-dev` in VS Code's user data (`~/Library/Application Support/Code` on macOS,
 *   `$XDG_CONFIG_HOME` or `~/.config` + `/Code` on Linux, `%APPDATA%\Code` on Windows; `Code - Insiders`,
 *   `VSCodium`, `Cursor`, `Windsurf` in the other editors: `--editor`). 4.x copies the 3.x file's
 *   servers into the shared file once and never looks again. Without `--editor`: the shared file if
 *   it exists, else the first 3.x file that exists, else the shared one. The entry is the flat form
 *   both read, `{ "type": "stdio", "command", "args", "env"? }` (4.x's CLI also writes
 *   `{ "transport": {...} }`, which counts as the same entry here). `disabled`, `autoApprove`,
 *   `timeout` and `metadata` are the user's: left as they are, kept when the entry is updated. Only
 *   `${env:NAME}` is expanded (utils/envExpansion.ts): a path with that is refused. Through npx the
 *   entry carries `env.PATH` (Cline passes its default environment plus the entry's `env`). MCP Apps:
 *   neither 3.88.1 nor 4.1.30's VS Code extension reads `ui://` resources into its chat, so the dashboard
 *   views do not draw there; the tools answer in text.
 * - Roo Code (`rooveterinaryinc.roo-cline`), read in github.com/RooCodeInc/Roo-Code at tag v3.54.0
 *   (commit 27001b2, 2026-05-15, the newest release); Roo Code was not run here. Two files, both
 *   `{ "mcpServers": { "<name>": {...} } }`, read by `McpHub` (src/services/mcp/McpHub.ts) with
 *   `JSON.parse`, so plain JSON: comments are refused. The project's is `.roo/mcp.json` (read only
 *   when it exists, watched for creation and change; "Roo Code automatically detects and loads this
 *   file", apps/docs/docs/features/mcp/using-mcp-in-roo.mdx), and wins over the global file for a
 *   server of the same name. The global one is `mcp_settings.json` (`GlobalFileNames.mcpSettings`,
 *   src/shared/globalFileNames.ts) in the `settings/` folder of the extension's global storage
 *   (`getSettingsDirectoryPath`, src/utils/storage.ts): `<VS Code user data>/User/globalStorage/
 *   rooveterinaryinc.roo-cline/settings/` (the id is `publisher.name`, `RooVeterinaryInc`,
 *   `roo-cline`; VS Code lowercases it for the folder), user data being `~/Library/Application
 *   Support/Code` on macOS, `$XDG_CONFIG_HOME` or `~/.config` on Linux, `%APPDATA%\Code` on Windows
 *   (also `Code - Insiders`, `VSCodium`, `Cursor`, `Windsurf`, as for Cline). The setting
 *   `roo-cline.customStoragePath` moves that folder (`getStorageBasePath`) and is not read here.
 *   The entry (`ServerConfigSchema`): stdio is `{ "type": "stdio" (optional), "command", "args",
 *   "env", "cwd" (default: the first workspace folder), "disabled", "timeout" (1 to 3600 seconds,
 *   default 60), "alwaysAllow" (tool names), "watchPaths", "disabledTools" }`; the user's `disabled`,
 *   `alwaysAllow`, `timeout`, `watchPaths` and `disabledTools` are kept, `cwd` is not. Roo expands
 *   `${env:NAME}` and `${workspaceFolder}` over the whole entry (`injectVariables`,
 *   src/utils/config.ts): a path with either is refused. Roo starts the server with the MCP SDK's
 *   default environment plus the entry's `env`, so through npx the entry carries `env.PATH` as for
 *   Claude Desktop. The project file is the default and `--global` writes the user file; the entry is
 *   the same in both (FounderKit is not tied to a project). `--editor code|insiders|vscodium|cursor|
 *   windsurf` picks the editor; without it the first of them whose file exists, else VS Code's. The
 *   Roo CLI keeps the same file under `~/.vscode-mock/global-storage/` and is not written here. MCP
 *   Apps: Roo's `use_mcp_tool` turns a tool's result into text and images
 *   (src/core/tools/UseMcpToolTool.ts); the source has no `ui://` handling, so the dashboard
 *   views do not draw there; the tools answer in text.
 * - Kilo Code (`kilocode.kilo-code`), read in github.com/Kilo-Org/kilocode at tag v7.10.0 (commit
 *   e615748, 2026-12-18, the newest release); Kilo Code was not run here. Kilo 7 is a fork of
 *   OpenCode (VS Code extension, CLI `kilo`, desktop app on one engine), so its config is
 *   OpenCode's with Kilo's names: `kilo.jsonc` or `kilo.json` (also `opencode.jsonc` / `opencode.json`),
 *   key `mcp`, entries `{ "type": "local", "command": [command, ...args], "environment", "cwd",
 *   "enabled", "timeout" }` (packages/core/src/v1/config/mcp.ts; `env` is accepted for `environment`).
 *   `kilo mcp add` picks the first of `kilo.jsonc`, `kilo.json`, `opencode.jsonc`, `opencode.json` in
 *   `.kilo/`, then `.kilocode/`, then the project folder that exists, else `kilo.json` in the project;
 *   with `--global` (and in its non-interactive form) the first of those four in the global folder, else
 *   `kilo.json` (packages/opencode/src/cli/cmd/mcp.ts, `resolveConfigPath`). The global folder is
 *   `$KILO_CONFIG_DIR`, else `$XDG_CONFIG_HOME/kilo`, else `~/.config/kilo` on every platform
 *   (packages/core/src/global.ts with xdg-basedir; the extension lists the same folder in
 *   packages/kilo-vscode/src/kilo-provider/config-file.ts). Files are read as JSONC with trailing
 *   commas allowed (`ConfigParse.jsonc`): comments and trailing commas are kept here, though `kilo
 *   mcp add` itself rewrites a `.json` file without comments (`KilocodeMcpConfig.format`). A local
 *   server starts in the workspace folder with the engine's environment plus the entry's
 *   `environment` (packages/opencode/src/mcp/index.ts, `connectLocal`). The entry is OpenCode's 1.x
 *   one, `enabled: true`, and through npx carries `environment.PATH` as above; the user's `timeout`
 *   is kept. As for OpenCode the project file is the default and `--global` the user file.
 *   `{env:NAME}` and `{file:path}` are substituted in the config text: a path with either is
 *   refused. MCP Apps: neither the extension nor the engine reads `ui://` resources into the chat, so
 *   the dashboard views do not draw there; the tools answer in text.
 * - Zed (the editor's built-in agent panel), read in github.com/zed-industries/zed at tag v1.33.0
 *   (commit 3b41dc2, the newest release) with the docs at that tag; Zed was not run here. MCP servers are
 *   `context_servers` in `settings.json` (docs/src/ai/mcp.md, "Settings -> AI -> MCP Servers"), a map of
 *   name to entry (`ContextServerSettingsContent`, crates/settings_content/src/project.rs: untagged,
 *   `Stdio { enabled (default true), remote, command, args, env, timeout }`, `Http { url, headers, ... }`,
 *   `Extension { settings }`). The stdio entry is the flat form, `{ "command": "<path>", "args": [...],
 *   "env": {...} }`. Older Zed wrote `{ "source": "custom", "command": { "path", "args", "env" } }`
 *   (the nested form, migrated to this one when Zed starts: crates/migrator, m_2025_11_25 and the
 *   flatten migration), so an old-shaped entry is replaced here, not kept. The user file is
 *   `settings.json` in Zed's config folder (crates/paths/src/paths.rs `config_dir()`): `~/.config/zed`
 *   on macOS (not `$XDG_CONFIG_HOME`), `$XDG_CONFIG_HOME/zed` on Linux and FreeBSD (`$FLATPAK_XDG_CONFIG_HOME`
 *   first under Flatpak), `%APPDATA%\Zed` on Windows. A project's is `.zed/settings.json` in a worktree root
 *   (`local_settings_file_relative_path`); the context server store reads each visible worktree's merged
 *   settings (crates/project/src/context_server_store.rs `resolve_all_context_server_settings`), but
 *   Zed starts no server from a project's file until the worktree is trusted (docs/src/worktree-trust.md:
 *   Restricted Mode stops "MCP servers from being installed and spawned"; global ones start regardless).
 *   Settings are JSONC (`parse_json_with_comments`, crates/settings_json, serde_json_lenient): comments
 *   and trailing commas are allowed, and kept. Zed starts a stdio server through the system shell with
 *   its own environment plus `env` (`ContextServer::stdio`, crates/context_server/src/transport/
 *   stdio_transport.rs), program and arguments quoted for that shell: so, as for Cursor, the entry is
 *   absolute Node (Zed started from the Dock has no shell PATH), through npx with `env.PATH`. As with
 *   Cursor, the project file is the default and `--global` writes the user file; the entry is the same in
 *   both (FounderKit is not tied to a project). The user's `enabled`, `remote` and `timeout` on the
 *   entry are kept. MCP Apps: Zed's MCP client (crates/context_server) declares only sampling, roots and
 *   experimental capabilities and has no `ui://` handling, so the dashboard views do not draw there; the
 *   tools answer in text.
 * - Continue (continue.dev: the VS Code and JetBrains extensions and the `cn` command line), read in
 *   github.com/continuedev/continue at tag v1.5.45 and v2.1.0-vscode with its docs (ported from Vibe Atlas
 *   f474ee2); Continue was not run here. A server is a "block" file in a `mcpServers/` folder, the project's
 *   `.continue/mcpServers/` or the one in Continue's global folder (`~/.continue`, or `$CONTINUE_GLOBAL_DIR`,
 *   core/util/paths.ts); docs/customize/deep-dives/mcp.mdx, "Quick Start": a block file has `name`, `version`,
 *   `schema` and one `mcpServers` entry (`blockSchema` in packages/config-yaml), `{ name, type: stdio, command,
 *   args, env, connectionTimeout }`. So FounderKit writes a file of its own, `founderkit.yaml`, whole: no file
 *   of the user's is edited. A file of that name that is not FounderKit's (no `name: FounderKit` block with a
 *   founderkit server) is refused, not overwritten; the user's `connectionTimeout` is kept; `--remove` deletes
 *   the file after the usual backup. `${{ ... }}` in a block file is a template (secrets, inputs): a path
 *   with one is refused. A relative `$CONTINUE_GLOBAL_DIR` is resolved by Continue from the folder it starts
 *   in, which is not known here: `--global` is refused then. Continue starts a stdio server in the first
 *   workspace folder; the entry is the GUI one (absolute Node, through npx with `env.PATH`). MCP tools work
 *   only in Agent mode. MCP Apps: Continue's chat view renders a tool's `ui://` resource in a sandboxed frame
 *   (read in its source), so the dashboard views should draw there; not run with FounderKit. The `cn` command
 *   line reads `~/.continue/config.yaml` and not these folders, which the reply says.
 * - Goose (Block's open-source agent: the `goose` CLI and Goose Desktop, one engine), read in
 *   github.com/block/goose at tag v1.64.0 with the docs at that tag (ported from Vibe Atlas 737b60b); Goose was
 *   not run here. MCP servers are "extensions" in `config.yaml`, key `extensions`, a map of key to entry
 *   (documentation/docs/guides/config-files.md, crates/goose/src/config/extensions.rs `ExtensionEntry { enabled,
 *   ..config }`; the stdio variant: `type: stdio`, `name`, `cmd`, `args`, `envs` (alias `env`), `env_keys`,
 *   `timeout` (default 300), `description`, `cwd`, `available_tools`; `enabled` has no default, an entry without
 *   it is skipped as malformed). The file is `Paths::config_dir()/config.yaml`: `$GOOSE_PATH_ROOT/config` when
 *   that is an absolute path, else `~/.config/goose` (`$XDG_CONFIG_HOME/goose`) on macOS and Linux and
 *   `%APPDATA%\Block\goose\config` on Windows. There is no project-level file (so no `--global`). Goose itself
 *   rewrites the whole file through serde_yaml when an extension changes, so its comments do not last; this
 *   edit (setup-yaml.ts) keeps them while the file is Goose's own plain block style, and refuses anything else.
 *   A missing file is not created: Goose's first run (`goose configure`: provider, default extensions) makes
 *   it. The user's `enabled`, `timeout`, `description`, `display_name`, `env_keys`, `available_tools` and
 *   `bundled` on the entry are kept. MCP Apps: Goose Desktop is a host since 1.19 (it attaches a tool's
 *   `_meta.ui.resourceUri` resource to the result and renders it in a sandboxed iframe, read in its source), so
 *   the dashboard views should draw there; not run with FounderKit. The CLI is a terminal: the tools answer in text.
 * - Qwen Code (github.com/QwenLM/qwen-code, an open-source fork of Gemini CLI), read at tag v0.30.9 (commit 07cb75e;
 *   ported from Vibe Atlas c1e08ba); Qwen Code was not run here. MCP servers are `mcpServers` in `settings.json`, Gemini
 *   CLI's `{ command, args, env?, cwd?, timeout?, trust? }` shape (packages/settings/src/config/settingsSchema.ts; `qwen
 *   mcp add`, packages/cli/src/commands/mcp/add.ts; docs/users/features/mcp.md: user scope `~/.qwen/settings.json`,
 *   project scope `.qwen/settings.json`). The user file is in Qwen Code's global folder, `$QWEN_HOME` when set (it
 *   replaces `~/.qwen` itself, unlike `GEMINI_CLI_HOME`; `~` is the home folder, a relative path is from the current
 *   folder: `Storage.getGlobalQwenDir`, packages/core/src/config/storage.ts). Qwen Code strips comments when it reads
 *   the file (`stripJsonComments`, packages/settings/src/config/settings.ts), so comments are kept. In an untrusted
 *   folder it connects no MCP server, user scope included. MCP Apps: Qwen Code's Web Shell (the browser UI `qwen serve`
 *   serves, which the desktop app also shows) is a host (packages/web-shell/client/components/messages/McpApp.tsx, the
 *   ext-apps AppBridge); the `qwen` terminal is not, so the dashboard views draw in the Web Shell only.
 * - Kimi CLI (github.com/MoonshotAI/kimi-cli), read at tag 1.52.0 (commit 9ab1286; ported from Vibe Atlas 41b94da,
 *   where the source was read); Kimi CLI was not run here. MCP servers are `mcpServers` in one user file,
 *   `<share>/mcp.json` (src/kimi_cli/cli/mcp.py `get_global_mcp_config_file`), `<share>` being `$KIMI_SHARE_DIR` taken
 *   as given (no `~`; a relative path from the current folder) or `~/.kimi` (src/kimi_cli/share.py). There is no
 *   project file (`--mcp-config-file` replaces the file for one run), so `--global` is refused. `kimi mcp add
 *   --transport stdio <name> -- <command> [args...]` writes `{ "command", "args", "env"? }`. Kimi CLI reads the file
 *   with `json.loads` and writes it back with `json.dumps(indent=2)`: plain JSON, so a file with comments or trailing
 *   commas is refused, not rewritten. A stdio server starts in Kimi CLI's work folder (FounderKit does not use it).
 *   MCP Apps: nothing in Kimi CLI renders a `ui://` resource (its terminal, `kimi web`, the ACP server for editors),
 *   so the dashboard views do not draw there and the tools answer in text.
 * - Crush (github.com/charmbracelet/crush, Charm's terminal agent), read at tag v1.1.0 (commit fab3133; ported from
 *   Vibe Atlas fbba57c, where the source was read); Crush was not run here. Its global JSON config is
 *   `$CRUSH_GLOBAL_CONFIG/crush.json`, else `crush/crush.json` in `$XDG_CONFIG_HOME`, else in `~/.config`, Windows too
 *   (internal/config/load.go `GlobalConfig`; internal/home `Config()` has no Windows branch). One file for every
 *   project, so `--global` is refused. Servers are the top-level `mcp` object, a stdio entry `{ "type": "stdio",
 *   "command", "args", "env"? }` (internal/config/config.go `MCPConfig`); `disabled`, `disabled_tools`,
 *   `enabled_tools`, `timeout` and `sessionless` on it are the user's and kept. Crush checks the file with
 *   `json.Valid`: plain JSON, so a file with comments or trailing commas is refused. Crush prefers a Bash `crushrc`
 *   beside it and calls the JSON "legacy", but reads both and merges them (a crushrc wins on the same key); FounderKit
 *   edits the JSON, which it can change and undo without running anyone's script, and `setup` prints the crushrc line
 *   too (`mcp add <name> --command ... --args ...`). Crush starts a stdio server in its workspace folder
 *   (agent/tools/mcp/init.go `createTransport`; FounderKit does not use it). It runs `command` and each of `args`
 *   through its shell's here-document expansion first (`ResolveValue`, mvdan.cc/sh `expand.Document`), so `$`, a
 *   backquote and a backslash before one of those three are escaped (`crushLiteral` in setup.ts). MCP Apps: nothing in
 *   Crush reads a `ui://` resource (a terminal UI), so the dashboard views do not draw there and the tools answer in
 *   text.
 */
import fs from "node:fs";
import path from "node:path";
import { GOOSE_KEEP, planGooseConfig, removeGooseConfig, YamlError } from "./setup-yaml";
import { clineEnvProblem, clineFiles, configFile, continueEnvProblem, continueYaml, entryFor, HOST_NAMES, rooFiles, SERVER_NAME, type ClineEditor, type RooEditor, type Host, type OpenCodeEntry, type SetupInput, type StdioEntry, type TargetOptions, type VscodeFile } from "./setup";

/** The entry keys Cline's own screens and CLI write to a server: the user's, not ours. */
export const CLINE_KEEP = ["disabled", "autoApprove", "timeout", "metadata"] as const;
/** The entry keys Roo's own screens write to a server (and `watchPaths`, `disabledTools`): the user's, not ours. */
export const ROO_KEEP = ["disabled", "alwaysAllow", "timeout", "watchPaths", "disabledTools"] as const;
/** Kilo's `timeout` on the entry is the user's. */
export const KILO_KEEP = ["timeout"] as const;
/** Zed's `enabled` (switched off in its MCP Servers screen), `remote` and `timeout` on the entry are the user's. */
export const ZED_KEEP = ["enabled", "remote", "timeout"] as const;
/** Crush's entry keys that are the user's (its MCP screens and docs set them). */
export const CRUSH_KEEP = ["disabled", "disabled_tools", "enabled_tools", "timeout", "sessionless"] as const;
/** Goose's entry keys that are the user's (setup-yaml.ts). */
export const GOOSE_KEEP_KEYS = GOOSE_KEEP;

/** A config file that does not parse, or holds the entry in a form this does not edit. */
export class ConfigError extends Error {}

export interface Target {
  host: Host;
  file: string;
  /** `yaml` is Continue's block file (FounderKit's own, written whole), `goose-yaml` Goose's config.yaml (setup-yaml.ts). */
  format: "json" | "toml" | "yaml" | "goose-yaml";
  /** The object that holds the servers: `servers` for VS Code's own file, `mcp` for OpenCode, `extensions` for Goose, `mcpServers` for the other files (the project's `.mcp.json` too). */
  key: string;
  /** JSON with `//` and `/* *\/` comments allowed (VS Code's own file, Cursor, Gemini CLI, Qwen Code, OpenCode, Copilot CLI, Kilo Code, Zed read them). */
  comments: boolean;
  /** Trailing commas allowed too (the JSONC of OpenCode, Kilo Code and Zed). */
  trailingCommas: boolean;
  entry: StdioEntry | OpenCodeEntry;
  /** Keys of an existing entry that belong to the user (Cline's `disabled`, `autoApprove`...): ignored when comparing, kept on update. */
  keep?: readonly string[];
}

export function target(host: Host, input: SetupInput, options: TargetOptions): Target {
  const ownVscodeFile = host === "vscode" && options.vscodeFile !== "root";
  return {
    host,
    file: configFile(host, input, options),
    format: host === "codex" ? "toml" : host === "continue" ? "yaml" : host === "goose" ? "goose-yaml" : "json",
    key: ownVscodeFile ? "servers" : host === "opencode" || host === "kilo" || host === "crush" ? "mcp" : host === "zed" ? "context_servers" : host === "goose" ? "extensions" : "mcpServers",
    // The project's .mcp.json is shared with Claude Code, which reads plain JSON: no comments there.
    comments: ownVscodeFile || host === "cursor" || host === "gemini" || host === "qwen" || host === "opencode" || host === "kilo" || host === "copilot" || host === "zed",
    trailingCommas: host === "opencode" || host === "kilo" || host === "zed",
    entry: entryFor(host, input),
    ...(host === "cline" ? { keep: CLINE_KEEP } : host === "roo" ? { keep: ROO_KEEP } : host === "kilo" ? { keep: KILO_KEEP } : host === "zed" ? { keep: ZED_KEEP } : host === "goose" ? { keep: GOOSE_KEEP_KEYS } : host === "crush" ? { keep: CRUSH_KEEP } : {}),
  };
}

/**
 * The same server, written either way: `type: "stdio"` and an empty `env` say nothing new.
 * OpenCode: a missing `enabled` is `true`, an empty `environment` none.
 */
export function sameEntry(existing: unknown, wanted: StdioEntry | OpenCodeEntry, keep: readonly string[] = []): boolean {
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) return false;
  let record = existing as Record<string, unknown>;
  // Cline 4's CLI writes { transport: { type, command, args, env }, disabled, ... }: the same server as the flat form.
  if (keep.length > 0 && record.transport && typeof record.transport === "object" && !Array.isArray(record.transport)) {
    const { transport, ...rest } = record;
    record = { ...rest, ...(transport as Record<string, unknown>) };
  }
  if (Array.isArray(wanted.command)) {
    const want = wanted as OpenCodeEntry;
    const env = record.environment;
    for (const key of Object.keys(record)) if (!["type", "command", "enabled", "environment"].includes(key) && !keep.includes(key)) return false;
    if (record.type !== "local" || (record.enabled !== undefined && record.enabled !== true)) return false;
    if (want.environment ? !deepEqual(env, want.environment) : env !== undefined && !(env && typeof env === "object" && !Array.isArray(env) && Object.keys(env).length === 0)) return false;
    return Array.isArray(record.command) && deepEqual(record.command, want.command);
  }
  wanted = wanted as StdioEntry;
  for (const [key, value] of Object.entries(record)) {
    if (key === "command" || key === "args") continue;
    if (keep.includes(key)) continue;
    if (key === "type" && value === "stdio") continue;
    if (key === "type" && value === "local" && wanted.type === "local") continue;
    // Copilot CLI: a missing `tools` is `["*"]`.
    if (key === "tools" && wanted.tools && deepEqual(value, wanted.tools)) continue;
    if (key === "env" && (wanted.env ? deepEqual(value, wanted.env) : value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)) continue;
    return false;
  }
  if (wanted.env && !deepEqual(record.env, wanted.env)) return false;
  return (
    record.command === wanted.command &&
    Array.isArray(record.args) &&
    record.args.length === wanted.args.length &&
    record.args.every((arg, i) => arg === wanted.args[i])
  );
}

export type EditStatus = "add" | "update" | "same" | "remove" | "absent";
export interface Edit {
  status: EditStatus;
  /** The whole new file (the old text when nothing changes). */
  text: string;
}
export interface JsonOptions {
  comments?: boolean;
  /** Trailing commas allowed, and kept (OpenCode). */
  trailingCommas?: boolean;
  /** The object that holds the servers (default `mcpServers`). */
  key?: string;
  name?: string;
  /** Keys of an existing entry that are the user's (Cline): not a difference, and carried into an updated entry. */
  keep?: readonly string[];
}

const newline = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");

// ---------------------------------------------------------------------------------------------
// JSON (and JSON with comments): one splice of the original text.

/** Comments replaced by spaces (line breaks kept), so offsets still point into the original. */
export function blankJsonComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && text[i + 1] === "/") {
      let j = i;
      while (j < text.length && text[j] !== "\n" && text[j] !== "\r") j++;
      out += " ".repeat(j - i);
      i = j;
    } else if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      const j = close === -1 ? text.length : close + 2;
      out += text.slice(i, j).replace(/[^\r\n]/g, " ");
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Trailing commas (before `}` or `]`) replaced by a space, in text whose comments are already blanked. */
export function blankTrailingCommas(text: string): string {
  let out = "";
  let i = 0;
  // The last character that is not white space, to tell a trailing comma from `{,}` or `[1,,]`.
  let before = "";
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      before = '"';
      i = j + 1;
      continue;
    }
    if (c === ",") {
      const next = text[skipWs(text, i + 1)];
      const trailing = (next === "}" || next === "]") && before !== "" && !"{[,".includes(before);
      out += trailing ? " " : c;
      if (!trailing) before = c;
    } else {
      out += c;
      if (!isWs(c)) before = c;
    }
    i++;
  }
  return out;
}

interface JsonMember {
  key: string;
  keyStart: number;
  valueStart: number;
  valueEnd: number;
}
interface JsonObject {
  start: number;
  /** Index of the closing `}`. */
  end: number;
  members: JsonMember[];
}

const isWs = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r";
function skipWs(s: string, i: number): number {
  while (isWs(s[i])) i++;
  return i;
}
function stringEnd(s: string, i: number): number {
  let j = i + 1;
  while (s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
  return j + 1;
}
/** End of the value at `i` in text already known to be valid JSON. */
function jsonValueEnd(s: string, i: number): number {
  const c = s[i];
  if (c === '"') return stringEnd(s, i);
  if (c === "{" || c === "[") {
    let depth = 0;
    let j = i;
    while (j < s.length) {
      const d = s[j]!;
      if (d === '"') {
        j = stringEnd(s, j);
        continue;
      }
      if (d === "{" || d === "[") depth++;
      else if (d === "}" || d === "]") {
        depth--;
        if (depth === 0) return j + 1;
      }
      j++;
    }
    return j;
  }
  let j = i;
  while (j < s.length && !isWs(s[j]) && s[j] !== "," && s[j] !== "}" && s[j] !== "]") j++;
  return j;
}
function jsonObject(s: string, start: number): JsonObject {
  const members: JsonMember[] = [];
  let i = skipWs(s, start + 1);
  while (s[i] !== "}") {
    const keyEnd = stringEnd(s, i);
    const key = JSON.parse(s.slice(i, keyEnd)) as string;
    const valueStart = skipWs(s, skipWs(s, keyEnd) + 1);
    const valueEnd = jsonValueEnd(s, valueStart);
    members.push({ key, keyStart: i, valueStart, valueEnd });
    i = skipWs(s, valueEnd);
    if (s[i] === ",") i = skipWs(s, i + 1);
  }
  return { start, end: i, members };
}

function parseJson(text: string, comments: boolean, trailingCommas = false): { blanked: string; uncommented: string; value: unknown; offset: number } {
  // A byte order mark is kept as it is and skipped.
  const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = text.slice(offset);
  const uncommented = comments ? blankJsonComments(body) : body;
  const blanked = trailingCommas ? blankTrailingCommas(uncommented) : uncommented;
  try {
    return { blanked, uncommented, value: JSON.parse(blanked), offset };
  } catch (error) {
    const allowed = trailingCommas ? " (comments and trailing commas allowed)" : comments ? " (comments allowed)" : "";
    throw new ConfigError(`not valid JSON${allowed}: ${(error as Error).message}`);
  }
}

/** The indent unit the file uses (its smallest indent), or two spaces. */
function indentUnit(text: string): string {
  let best: string | null = null;
  for (const match of text.matchAll(/^([ \t]+)\S/gm)) {
    const ws = match[1]!;
    if (ws.startsWith("\t")) return "\t";
    if (best === null || ws.length < best.length) best = ws;
  }
  return best && best.length <= 8 ? best : "  ";
}
/** The whitespace that starts the line `i` is on. */
function lineIndent(s: string, i: number): string {
  let start = i;
  while (start > 0 && s[start - 1] !== "\n" && s[start - 1] !== "\r") start--;
  return /^[ \t]*/.exec(s.slice(start))![0];
}
/** True when `i` is the first non-blank character on its line. */
function startsLine(s: string, i: number): boolean {
  return /^[ \t]*$/.test(s.slice(0, i).split(/\r?\n|\r/).pop()!);
}

function formatJson(value: unknown, unit: string, indent: string, nl: string): string {
  return JSON.stringify(value, null, unit).split("\n").join(nl + indent);
}

/** The end of the line `i` is on (the index of its line break, or the end of the text). */
function lineEndAt(s: string, i: number): number {
  while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
  return i;
}
/** The start of the line `i` is on. */
function lineStartAt(s: string, i: number): number {
  while (i > 0 && s[i - 1] !== "\n" && s[i - 1] !== "\r") i--;
  return i;
}
/**
 * True when the original text holds a comment where the blanked one has only spaces. `s` keeps the
 * trailing commas (a trailing comma is not a comment).
 */
const hasComment = (orig: string, s: string, from: number, to: number) => orig.slice(from, to) !== s.slice(from, to);
/** `i` moved past spaces and tabs (not line breaks). */
function skipSpaces(s: string, i: number): number {
  while (s[i] === " " || s[i] === "\t") i++;
  return i;
}
/** One whole comment, alone after a value on its line: `// note` or `/* note *\/`. */
const LINE_COMMENT = /^[ \t]*(?:\/\/.*|\/\*(?:(?!\*\/).)*\*\/)[ \t]*$/;

/** The offset after a trailing comma that follows `at` (in text with its commas, `u`), or -1. */
function trailingCommaEnd(u: string, at: number): number {
  const i = skipWs(u, at);
  if (u[i] !== ",") return -1;
  const next = u[skipWs(u, i + 1)];
  return next === "}" || next === "]" ? i + 1 : -1;
}

/**
 * Inserts `"name": value` as the last member of `obj` (whose text is `s` with comments and trailing
 * commas blanked; `orig` is the same text with them, and `u` with only the comments blanked, all at
 * the same offsets). Comments stay where they were: one after the last member on its line stays on
 * that line, and one in an empty object stays inside it. When the last member ends with a trailing
 * comma, the new member goes on its own line after that one, with a trailing comma too.
 */
function insertMember(s: string, orig: string, obj: JsonObject, name: string, value: unknown, unit: string, nl: string, u = s): { at: number; end: number; text: string } {
  const multiline = /[\r\n]/.test(s.slice(obj.start, obj.end));
  const objIndent = lineIndent(s, obj.start);
  if (obj.members.length === 0) {
    const inner = objIndent + unit;
    const member = `${JSON.stringify(name)}: ${formatJson(value, unit, inner, nl)}`;
    if (!hasComment(orig, u, obj.start, obj.end)) return { at: obj.start, end: obj.end + 1, text: `{${nl}${inner}${member}${nl}${objIndent}}` };
    // Keep the comment: the member goes after it, on its own line before the closing brace.
    const closing = lineStartAt(s, obj.end);
    if (closing > obj.start && s.slice(closing, obj.end).trim() === "") return { at: closing, end: obj.end, text: `${inner}${member}${nl}${objIndent}` };
    return { at: obj.end, end: obj.end, text: `${isWs(s[obj.end - 1]) ? "" : " "}${JSON.stringify(name)}: ${JSON.stringify(value)} ` };
  }
  const last = obj.members.at(-1)!;
  if (!multiline) return { at: last.valueEnd, end: last.valueEnd, text: `, ${JSON.stringify(name)}: ${JSON.stringify(value)}` };
  const indent = startsLine(s, last.keyStart) ? lineIndent(s, last.keyStart) : objIndent + unit;
  const member = `${nl}${indent}${JSON.stringify(name)}: ${formatJson(value, unit, indent, nl)}`;
  const comma = trailingCommaEnd(u, last.valueEnd);
  if (comma !== -1) {
    // After the comma, and after the rest of its line when that is blank (a comment is blanked in `u`).
    let at = skipSpaces(u, comma);
    if (u[at] !== "\n" && u[at] !== "\r") at = comma;
    return { at, end: at, text: `${member},` };
  }
  const eol = lineEndAt(s, last.valueEnd);
  const tail = orig.slice(last.valueEnd, eol);
  if (eol < obj.end && hasComment(orig, u, last.valueEnd, eol) && LINE_COMMENT.test(tail)) {
    // `"other": {...} // note` becomes `"other": {...}, // note` and the new member goes on the next line.
    return { at: last.valueEnd, end: eol, text: `,${tail}${member}` };
  }
  return { at: last.valueEnd, end: last.valueEnd, text: `,${member}` };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Everything in the parsed file except `<key>[name]`, to check an edit touched nothing else. */
function withoutEntry(value: unknown, key: string, name: string): unknown {
  const root = { ...(value as Record<string, unknown>) };
  const servers = root[key];
  if (servers && typeof servers === "object" && !Array.isArray(servers)) {
    const rest = { ...(servers as Record<string, unknown>) };
    delete rest[name];
    root[key] = rest;
    if (Object.keys(rest).length === 0) delete root[key];
  }
  return root;
}

interface JsonLocation {
  parsed: Record<string, unknown>;
  blanked: string;
  /** The text with comments blanked and trailing commas kept. */
  uncommented: string;
  offset: number;
  root: JsonObject;
  servers: JsonObject | null;
  member: JsonMember | null;
}
function locateJson(text: string, comments: boolean, key: string, name: string, trailingCommas = false): JsonLocation {
  const { blanked, uncommented, value, offset } = parseJson(text, comments, trailingCommas);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConfigError("the file is not a JSON object.");
  const root = jsonObject(blanked, skipWs(blanked, 0));
  // JSON.parse keeps the last of repeated keys: so does this.
  const serversMember = root.members.filter((m) => m.key === key).at(-1);
  let servers: JsonObject | null = null;
  if (serversMember) {
    if (blanked[serversMember.valueStart] !== "{") throw new ConfigError(`"${key}" is not an object.`);
    servers = jsonObject(blanked, serversMember.valueStart);
  }
  const copies = servers?.members.filter((m) => m.key === name) ?? [];
  if (copies.length > 1) throw new ConfigError(`"${key}" names "${name}" ${copies.length} times: keep one by hand.`);
  const member = copies[0] ?? null;
  return { parsed: value as Record<string, unknown>, blanked, uncommented, offset, root, servers, member };
}

function spliceJson(text: string, loc: JsonLocation, at: number, end: number, insert: string): string {
  return text.slice(0, loc.offset + at) + insert + text.slice(loc.offset + end);
}

function checkJson(oldText: string | null, newText: string, comments: boolean, key: string, name: string, wanted: StdioEntry | OpenCodeEntry | null, trailingCommas = false, keep: readonly string[] = []): void {
  const before = oldText === null || oldText.trim() === "" ? {} : parseJson(oldText, comments, trailingCommas).value;
  const after = parseJson(newText, comments, trailingCommas).value as Record<string, unknown>;
  const entry = (after[key] as Record<string, unknown> | undefined)?.[name];
  const entryOk = wanted ? sameEntry(entry, wanted, keep) : entry === undefined;
  if (!entryOk || !deepEqual(withoutEntry(before, key, name), withoutEntry(after, key, name))) {
    throw new Error("internal check failed: the edited file would differ in more than the founderkit entry. Nothing was written.");
  }
}

/** Adds or updates `<key>[name]` (`mcpServers` unless said), changing nothing else. */
export function planJson(text: string | null, entry: StdioEntry | OpenCodeEntry, options: JsonOptions = {}): Edit {
  const name = options.name ?? SERVER_NAME;
  const key = options.key ?? "mcpServers";
  const comments = options.comments ?? false;
  const trailing = options.trailingCommas ?? false;
  const keep = options.keep ?? [];
  if (text === null || text.trim() === "") {
    const created = `${JSON.stringify({ [key]: { [name]: entry } }, null, 2)}\n`;
    return { status: "add", text: created };
  }
  const loc = locateJson(text, comments, key, name, trailing);
  const nl = newline(text);
  const unit = indentUnit(loc.blanked);
  let next: string;
  let status: EditStatus;
  if (loc.member) {
    const old = JSON.parse(loc.blanked.slice(loc.member.valueStart, loc.member.valueEnd));
    if (sameEntry(old, entry, keep)) return { status: "same", text };
    const multiline = /[\r\n]/.test(loc.blanked.slice(loc.servers!.start, loc.servers!.end));
    const indent = lineIndent(loc.blanked, loc.member.keyStart);
    // The user's own settings on the entry (Cline's disabled, autoApprove...) survive the update.
    const kept = keep.length > 0 && old && typeof old === "object" && !Array.isArray(old) ? Object.fromEntries(Object.entries(old).filter(([k]) => keep.includes(k))) : {};
    const merged = { ...entry, ...kept };
    const value = multiline ? formatJson(merged, unit, indent, nl) : JSON.stringify(merged);
    next = spliceJson(text, loc, loc.member.valueStart, loc.member.valueEnd, value);
    status = "update";
  } else if (loc.servers) {
    const ins = insertMember(loc.blanked, text.slice(loc.offset), loc.servers, name, entry, unit, nl, loc.uncommented);
    next = spliceJson(text, loc, ins.at, ins.end, ins.text);
    status = "add";
  } else {
    const ins = insertMember(loc.blanked, text.slice(loc.offset), loc.root, key, { [name]: entry }, unit, nl, loc.uncommented);
    next = spliceJson(text, loc, ins.at, ins.end, ins.text);
    status = "add";
  }
  checkJson(text, next, comments, key, name, entry, trailing, keep);
  return { status, text: next };
}

/** Takes `<key>[name]` out, changing nothing else (an emptied `<key>` stays, as `{}`). */
export function removeJson(text: string | null, options: JsonOptions = {}): Edit {
  const name = options.name ?? SERVER_NAME;
  const key = options.key ?? "mcpServers";
  const comments = options.comments ?? false;
  const trailing = options.trailingCommas ?? false;
  if (text === null || text.trim() === "") return { status: "absent", text: text ?? "" };
  const loc = locateJson(text, comments, key, name, trailing);
  if (!loc.member || !loc.servers) return { status: "absent", text };
  const members = loc.servers.members;
  const i = members.indexOf(loc.member);
  const s = loc.blanked;
  const orig = text.slice(loc.offset);
  const member = loc.member;
  const u = loc.uncommented;
  const trailingEnd = trailingCommaEnd(u, member.valueEnd);
  // From the line break before the member's line (when it starts the line), so its line goes whole.
  const lineFrom = startsLine(s, member.keyStart) && lineStartAt(s, member.keyStart) > 0 ? lineStartAt(s, member.keyStart) - (s[lineStartAt(s, member.keyStart) - 2] === "\r" ? 2 : 1) : member.keyStart;
  let next: string;
  if (members.length === 1) {
    // Alone in the object: empty it, unless it holds comments, which stay.
    next = hasComment(orig, u, loc.servers.start + 1, loc.servers.end) ? spliceJson(text, loc, Math.max(lineFrom, loc.servers.start + 1), lineFrom === member.keyStart ? skipSpaces(s, member.valueEnd) : member.valueEnd, "") : spliceJson(text, loc, loc.servers.start + 1, loc.servers.end, "");
  } else if (i === members.length - 1 && trailingEnd !== -1 && lineFrom !== member.keyStart) {
    // The last member on its own line with a trailing comma (as insertMember writes it): that line
    // goes, from the line break before it to the comma.
    next = spliceJson(text, loc, lineFrom, trailingEnd, "");
  } else if (i > 0) {
    // With a member before it: from the end of that member to the end of this one (the comma
    // between them goes). A comment in between stays: then only the comma and this member's lines go.
    const prev = members[i - 1]!.valueEnd;
    if (!hasComment(orig, u, prev, member.keyStart)) next = spliceJson(text, loc, prev, member.valueEnd, "");
    else {
      const comma = s.indexOf(",", prev);
      const from = Math.max(lineFrom, comma + 1);
      next = text.slice(0, loc.offset + comma) + text.slice(loc.offset + comma + 1, loc.offset + from) + text.slice(loc.offset + member.valueEnd);
    }
  } else next = spliceJson(text, loc, member.keyStart, members[1]!.keyStart, "");
  checkJson(text, next, comments, key, name, null, trailing);
  return { status: "remove", text: next };
}

// ---------------------------------------------------------------------------------------------
// TOML: a structural scan (enough to refuse a broken file and to find tables and keys), then one
// splice: the `[mcp_servers.founderkit]` table is replaced, appended or cut.

export interface TomlStatement {
  kind: "table" | "array" | "kv";
  /** Full key path: the table's for a header, table + key for a key/value line. */
  path: string[];
  /** Offset of the statement's line start. */
  start: number;
  /** Offset after the statement's line break (or the end of the text). */
  end: number;
  /** Raw value text, for key/value lines. */
  value?: string;
}

const BARE_KEY = /[A-Za-z0-9_-]/;
const SCALAR =
  /^(?:true|false|[+-]?(?:inf|nan)|[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?|0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*|\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

/** Scans a TOML file into its statements. Throws ConfigError with the line on anything malformed. */
export function scanToml(text: string): TomlStatement[] {
  const s = text.charCodeAt(0) === 0xfeff ? ` ${text.slice(1)}` : text;
  const statements: TomlStatement[] = [];
  let i = 0;
  const lineOf = (at: number) => s.slice(0, at).split("\n").length;
  const fail = (at: number, why: string): never => {
    throw new ConfigError(`not valid TOML (line ${lineOf(at)}: ${why}).`);
  };
  const spaces = () => {
    while (s[i] === " " || s[i] === "\t") i++;
  };
  /** Spaces, line breaks and comments (inside arrays). */
  const blank = () => {
    for (;;) {
      spaces();
      if (s[i] === "#") while (i < s.length && s[i] !== "\n") i++;
      else if (s[i] === "\n" || (s[i] === "\r" && s[i + 1] === "\n")) i += s[i] === "\r" ? 2 : 1;
      else return;
    }
  };
  const lineEnd = () => {
    spaces();
    if (s[i] === "#") while (i < s.length && s[i] !== "\n") i++;
    if (s[i] === "\r" && s[i + 1] === "\n") i += 2;
    else if (s[i] === "\n") i++;
    else if (i < s.length) fail(i, `unexpected ${JSON.stringify(s[i])}`);
  };
  const basicString = (): string => {
    const start = i++;
    while (s[i] !== '"') {
      if (i >= s.length || s[i] === "\n") fail(start, "a string is not closed");
      i += s[i] === "\\" ? 2 : 1;
    }
    i++;
    return tomlString(s.slice(start, i)) ?? fail(start, "a bad escape in a string");
  };
  const literalString = (): string => {
    const start = i++;
    while (s[i] !== "'") {
      if (i >= s.length || s[i] === "\n") fail(start, "a string is not closed");
      i++;
    }
    i++;
    return s.slice(start + 1, i - 1);
  };
  const key = (): string[] => {
    const parts: string[] = [];
    for (;;) {
      spaces();
      if (s[i] === '"') parts.push(basicString());
      else if (s[i] === "'") parts.push(literalString());
      else {
        const start = i;
        while (i < s.length && BARE_KEY.test(s[i]!)) i++;
        if (i === start) fail(i, "a key is missing");
        parts.push(s.slice(start, i));
      }
      spaces();
      if (s[i] !== ".") return parts;
      i++;
    }
  };
  const value = (): void => {
    spaces();
    const c = s[i];
    if (c === '"' || c === "'") {
      const triple = c.repeat(3);
      if (s.startsWith(triple, i)) {
        const start = i;
        i += 3;
        for (;;) {
          if (i >= s.length) fail(start, "a multi-line string is not closed");
          if (c === '"' && s[i] === "\\") i += 2;
          else if (s.startsWith(triple, i)) {
            // Up to two quotes may end the content right before the closing three.
            for (let extra = 0; extra < 2 && s[i + 3] === c; extra++) i++;
            i += 3;
            return;
          } else i++;
        }
      }
      if (c === '"') basicString();
      else literalString();
      return;
    }
    if (c === "[") {
      i++;
      blank();
      while (s[i] !== "]") {
        value();
        blank();
        if (s[i] === ",") {
          i++;
          blank();
        } else if (s[i] !== "]") fail(i, "an array is not closed");
      }
      i++;
      return;
    }
    if (c === "{") {
      i++;
      blank();
      while (s[i] !== "}") {
        key();
        if (s[i] !== "=") fail(i, "expected = in an inline table");
        i++;
        value();
        blank();
        if (s[i] === ",") {
          i++;
          blank();
        } else if (s[i] !== "}") fail(i, "an inline table is not closed");
      }
      i++;
      return;
    }
    const start = i;
    while (i < s.length && !/[\s,\]}#]/.test(s[i]!)) i++;
    // A date and a time may be separated by one space.
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.slice(start, i)) && s[i] === " " && /^\d{2}:/.test(s.slice(i + 1, i + 4))) {
      i++;
      while (i < s.length && !/[\s,\]}#]/.test(s[i]!)) i++;
    }
    if (!SCALAR.test(s.slice(start, i))) fail(start, i === start ? "a value is missing" : `${JSON.stringify(s.slice(start, i))} is not a TOML value`);
  };

  let table: string[] = [];
  const tables = new Set<string>();
  let keys = new Set<string>();
  const id = (parts: string[]) => JSON.stringify(parts);
  for (;;) {
    blank();
    if (i >= s.length) break;
    const lineStart = s.lastIndexOf("\n", i - 1) + 1;
    if (s[i] === "[") {
      const array = s[i + 1] === "[";
      i += array ? 2 : 1;
      const parts = key();
      if (s[i] !== "]" || (array && s[i + 1] !== "]")) fail(i, "a table header is not closed");
      i += array ? 2 : 1;
      lineEnd();
      if (!array) {
        if (tables.has(id(parts))) fail(lineStart, `table [${parts.join(".")}] is defined twice`);
        tables.add(id(parts));
      }
      table = parts;
      keys = new Set();
      statements.push({ kind: array ? "array" : "table", path: parts, start: lineStart, end: i });
    } else {
      const parts = key();
      if (s[i] !== "=") fail(i, "expected =");
      i++;
      spaces();
      const valueStart = i;
      value();
      const raw = s.slice(valueStart, i);
      lineEnd();
      const full = [...table, ...parts];
      if (keys.has(id(full))) fail(lineStart, `key ${parts.join(".")} is defined twice`);
      keys.add(id(full));
      statements.push({ kind: "kv", path: full, start: lineStart, end: i, value: raw });
    }
  }
  return statements;
}

/** A TOML basic or literal string's value, or undefined. */
export function tomlString(raw: string): string | undefined {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'") && !raw.startsWith("'''")) return raw.slice(1, -1);
  if (!(raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) || raw.startsWith('"""')) return undefined;
  let out = "";
  for (let i = 1; i < raw.length - 1; i++) {
    const c = raw[i]!;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = raw[++i];
    const simple: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
    if (e !== undefined && e in simple) out += simple[e];
    else if (e === "u" || e === "U") {
      const hex = raw.slice(i + 1, i + 1 + (e === "u" ? 4 : 8));
      if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== (e === "u" ? 4 : 8)) return undefined;
      const code = parseInt(hex, 16);
      if (code > 0x10ffff) return undefined;
      out += String.fromCodePoint(code);
      i += hex.length;
    } else return undefined;
  }
  return out;
}

/** A TOML array of strings (one line), or undefined. */
function tomlStringArray(raw: string): string[] | undefined {
  const body = raw.trim();
  if (!body.startsWith("[") || !body.endsWith("]")) return undefined;
  const out: string[] = [];
  const re = /\s*("(?:[^"\\\n]|\\.)*"|'[^'\n]*')\s*(,|$)/y;
  const inner = body.slice(1, -1).trim();
  if (inner === "") return out;
  re.lastIndex = 0;
  while (re.lastIndex < inner.length) {
    const match = re.exec(inner);
    if (!match) return undefined;
    const value = tomlString(match[1]!);
    if (value === undefined) return undefined;
    out.push(value);
    if (match[2] === "") break;
  }
  return out;
}

/** A TOML basic string: JSON's escaping is TOML's (`\\`, `\"`, `\n`, `\uXXXX`). */
export function tomlQuote(value: string): string {
  return JSON.stringify(value);
}

const isOurs = (p: string[], name: string) => p.length >= 2 && p[0] === "mcp_servers" && p[1] === name;

interface TomlBlock {
  start: number;
  end: number;
  statements: TomlStatement[];
}
function tomlBlock(text: string, name: string): { statements: TomlStatement[]; block: TomlBlock | null } {
  const statements = scanToml(text);
  const header = statements.findIndex((st) => st.kind === "table" && st.path.length === 2 && isOurs(st.path, name));
  let block: TomlBlock | null = null;
  if (header !== -1) {
    let last = header;
    for (let j = header + 1; j < statements.length; j++) {
      const st = statements[j]!;
      if (st.kind !== "kv" && !isOurs(st.path, name)) break;
      last = j;
    }
    block = { start: statements[header]!.start, end: statements[last]!.end, statements: statements.slice(header, last + 1) };
  }
  // The entry in a form a table splice cannot handle: dotted keys or an inline table, or an
  // array of tables.
  for (const st of statements) {
    if (block?.statements.includes(st)) continue;
    const inline = st.kind === "kv" && (isOurs(st.path, name) || (st.path.length === 1 && st.path[0] === "mcp_servers"));
    const arrays = st.kind === "array" && st.path[0] === "mcp_servers";
    if (inline || arrays || (st.kind !== "kv" && isOurs(st.path, name))) {
      throw new ConfigError(`mcp_servers is written in a form this does not edit (line ${text.slice(0, st.start).split("\n").length}): add or remove the [mcp_servers.${name}] entry by hand.`);
    }
  }
  return { statements, block };
}

function tomlTable(entry: StdioEntry, name: string, nl: string): string {
  return [`[mcp_servers.${name}]`, `command = ${tomlQuote(entry.command)}`, `args = [${entry.args.map(tomlQuote).join(", ")}]`, ""].join(nl);
}

function checkToml(oldText: string, newText: string, name: string, wanted: StdioEntry | null): void {
  const outside = (text: string) =>
    scanToml(text)
      .filter((st) => !isOurs(st.path, name))
      .map((st) => `${st.kind} ${JSON.stringify(st.path)} ${text.slice(st.start, st.end).trimEnd()}`);
  const before = outside(oldText);
  const after = outside(newText);
  const { block } = tomlBlock(newText, name);
  const ok = wanted ? block !== null && sameTomlEntry(block, wanted) : block === null;
  if (!ok || before.length !== after.length || before.some((line, i) => line !== after[i])) {
    throw new Error("internal check failed: the edited file would differ in more than the founderkit entry. Nothing was written.");
  }
}

function sameTomlEntry(block: TomlBlock, entry: StdioEntry): boolean {
  const kvs = block.statements.filter((st) => st.kind === "kv");
  if (block.statements.length !== kvs.length + 1 || kvs.length !== 2) return false;
  const get = (k: string) => kvs.find((st) => st.path.length === 3 && st.path[2] === k)?.value;
  const command = get("command");
  const args = get("args");
  if (command === undefined || args === undefined) return false;
  const parsedArgs = tomlStringArray(args);
  return tomlString(command.trim()) === entry.command && parsedArgs !== undefined && parsedArgs.length === entry.args.length && parsedArgs.every((a, i) => a === entry.args[i]);
}

/** Adds or replaces the `[mcp_servers.<name>]` table, changing nothing else. */
export function planToml(text: string | null, entry: StdioEntry, name = SERVER_NAME): Edit {
  const old = text ?? "";
  const nl = newline(old);
  const { block } = tomlBlock(old, name);
  const table = tomlTable(entry, name, nl);
  let next: string;
  let status: EditStatus;
  if (block) {
    if (sameTomlEntry(block, entry)) return { status: "same", text: old };
    next = old.slice(0, block.start) + table + old.slice(block.end);
    status = "update";
  } else {
    let base = old;
    if (base.trim() !== "") {
      if (!base.endsWith("\n")) base += nl;
      if (!base.endsWith(nl + nl)) base += nl;
    } else base = "";
    next = base + table;
    status = "add";
  }
  checkToml(old, next, name, entry);
  return { status, text: next };
}

/** Takes the `[mcp_servers.<name>]` table out (with its subtables), changing nothing else. */
export function removeToml(text: string | null, name = SERVER_NAME): Edit {
  if (text === null) return { status: "absent", text: "" };
  const nl = newline(text);
  const { block } = tomlBlock(text, name);
  if (!block) return { status: "absent", text };
  let before = text.slice(0, block.start);
  let after = text.slice(block.end);
  // One blank line between what was around the table, as Codex leaves it.
  if ((before === "" || before.endsWith(nl + nl)) && after.startsWith(nl)) after = after.slice(nl.length);
  if (after.trim() === "" && before.endsWith(nl + nl)) before = before.replace(/(\r?\n)+$/, nl);
  const next = before + after;
  checkToml(text, next, name, null);
  return { status: "remove", text: next };
}

// ---------------------------------------------------------------------------------------------
// The diff shown before writing.

/**
 * A unified diff of one change. Every edit here is a single splice, so the changed lines are the
 * ones between the common first and last lines: no line matching needed, even for a large
 * `~/.claude.json`.
 */
// ---------------------------------------------------------------------------------------------
// Continue's block file (YAML): a file of FounderKit's own, written whole; no other file is edited.

const CONTINUE_OURS = /^name:[ \t]*["']?FounderKit["']?[ \t]*$/m;
const CONTINUE_SERVER = new RegExp(`^[ \\t]*-[ \\t]*name:[ \\t]*["']?${SERVER_NAME}["']?[ \\t]*$`, "m");
const isContinueBlock = (text: string) => CONTINUE_OURS.test(text) && CONTINUE_SERVER.test(text);

/**
 * The block file `founderkit.yaml` (see `continueYaml`). A missing or blank file is made; our own is rewritten when it differs
 * (the user's `connectionTimeout` stays; anything else added by hand is replaced, and the backup has it); a file of that name that is
 * not ours is refused, not overwritten.
 */
export function planYaml(text: string | null, entry: StdioEntry): Edit {
  if (text === null || text.trim() === "") return { status: "add", text: continueYaml(entry) };
  if (!isContinueBlock(text)) throw new ConfigError(`it is not the file FounderKit writes (no "name: FounderKit" block with a ${SERVER_NAME} server).`);
  const timeout = /^[ \t]+connectionTimeout:[ \t]*([0-9.]+)[ \t]*$/m.exec(text)?.[1];
  const next = continueYaml(entry, newline(text), timeout);
  return { status: next === text ? "same" : "update", text: next };
}

/** Removes the block file when it is ours: the new text is empty, and the file is deleted. */
export function removeYaml(text: string | null): Edit {
  if (text === null || !isContinueBlock(text)) return { status: "absent", text: text ?? "" };
  return { status: "remove", text: "" };
}

export function unifiedDiff(oldText: string | null, newText: string, file: string, context = 3): string {
  const split = (text: string) => (text === "" ? [] : text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));
  const a = split(oldText ?? "");
  const b = split(newText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const from = Math.max(0, head - context);
  const aEnd = a.length - tail;
  const bEnd = b.length - tail;
  const aTo = Math.min(a.length, aEnd + context);
  const bTo = Math.min(b.length, bEnd + context);
  const range = (start: number, count: number) => `${count === 0 ? start : start + 1},${count}`;
  const lines = [
    `--- ${oldText === null ? "/dev/null" : file}`,
    `+++ ${file}`,
    `@@ -${range(from, aTo - from)} +${range(from, bTo - from)} @@`,
    ...a.slice(from, head).map((l) => ` ${l}`),
    ...a.slice(head, aEnd).map((l) => `-${l}`),
    ...b.slice(head, bEnd).map((l) => `+${l}`),
    ...a.slice(aEnd, aTo).map((l) => ` ${l}`),
  ];
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// Running it.

export interface ClaudeCli {
  /** The `claude` executable on PATH that can be started without a shell, or null. */
  find(env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null;
  run(exe: string, args: string[], env: Record<string, string | undefined>): { status: number | null; stdout: string; stderr: string };
}

export interface SetupWriteRun {
  action: "write" | "remove";
  host: Host;
  /** Write without asking. */
  yes: boolean;
  /** Cursor, OpenCode, Roo Code, Kilo Code, Zed and Continue: the user's file instead of the project's. */
  global: boolean;
  /** VS Code: `root` writes the project's `.mcp.json` instead of `.vscode/mcp.json` (default `vscode`). */
  vscodeFile?: VscodeFile;
  /** Cline: which settings file (`setup --write cline --editor code`); default: found by looking. Roo Code with --global: which editor's storage (`shared` is refused). */
  editor?: ClineEditor;
  input: SetupInput;
  home: string;
  env: Record<string, string | undefined>;
  /** Asks a yes/no question in the terminal; null when there is no terminal to ask in. */
  confirm: ((question: string) => Promise<boolean>) | null;
  out: (text: string) => void;
  claude: ClaudeCli;
  /** How to run setup again, for the messages (`node .../index.js` or `npx -y <spec>`). */
  rerun?: string;
  now?: () => Date;
}

/** Finds `claude` on PATH. On Windows only `claude.exe`: a `.cmd` shim needs cmd.exe, which mangles a JSON argument. */
export function findOnPath(name: string, env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null {
  const p = platform === "win32" ? path.win32 : path.posix;
  const names = platform === "win32" ? [`${name}.exe`] : [name];
  for (const dir of (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":")) {
    if (!dir) continue;
    for (const n of names) {
      const candidate = p.join(dir, n);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return null;
}

function readConfig(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new ConfigError(`cannot read it (${(error as Error).message}).`);
  }
}

function stamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/** Copies the file beside itself, with the same permissions (`~/.claude.json` is private). */
export function backup(file: string, date: Date): string {
  let copy = `${file}.founderkit-${stamp(date)}.bak`;
  for (let n = 2; fs.existsSync(copy); n++) copy = `${file}.founderkit-${stamp(date)}-${n}.bak`;
  const mode = fs.statSync(file).mode & 0o777;
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(copy, mode);
  return copy;
}

/** Windows rename contention codes: another process (an editor, antivirus, the indexer) has the file open. */
const WINDOWS_RENAME_CONTENTION = new Set(['EPERM', 'EACCES', 'EBUSY']);
/** How long a Windows replace of a config file keeps retrying before the error is reported (ms). */
const WINDOWS_RENAME_RETRY_MS = 10_000;

/** Sleeps this thread without spinning: Node's main thread has no synchronous sleep. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Knobs for the sync rename retry; production uses the defaults, tests inject fakes. */
export interface RenameSyncRetryHooks {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => void;
  sleep?: (ms: number) => void;
  now?: () => number;
  retryMs?: number;
}

/**
 * `fs.renameSync`, retried briefly on Windows, as the store's `renameReplacing` does for the
 * workspace: replacing a config file that an editor (VS Code watching its mcp.json), antivirus scan
 * or the search indexer has open fails there with EPERM, EACCES or EBUSY for a few milliseconds, or
 * longer while a busy reader keeps reopening it. Here: up to about 10 s, then the error. Elsewhere
 * it is a plain rename.
 */
export function renameSyncReplacing(from: string, to: string, hooks: RenameSyncRetryHooks = {}): void {
  const platform = hooks.platform ?? process.platform;
  const rename = hooks.rename ?? fs.renameSync;
  const sleep = hooks.sleep ?? sleepSync;
  const now = hooks.now ?? Date.now;
  const retryMs = hooks.retryMs ?? WINDOWS_RENAME_RETRY_MS;
  const started = now();
  for (let attempt = 0; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (platform !== 'win32' || !WINDOWS_RENAME_CONTENTION.has(code) || now() - started > retryMs) throw err;
      sleep(Math.min(10 * 2 ** attempt, 250));
    }
  }
}

/** Writes through a temporary file in the same folder and a rename, keeping the file's permissions. */
function writeAtomic(file: string, text: string, newMode?: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let mode: number | undefined;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {
    mode = newMode;
  }
  const temp = `${file}.founderkit-${process.pid}.tmp`;
  fs.writeFileSync(temp, text, mode === undefined ? undefined : { mode });
  if (mode !== undefined) fs.chmodSync(temp, mode);
  renameSyncReplacing(temp, file);
}

/** Claude Code entries for one project (local scope), which win over the user entry there. */
function localClaudeEntries(text: string | null, name: string): string[] {
  if (!text) return [];
  try {
    const projects = (JSON.parse(text) as { projects?: Record<string, { mcpServers?: Record<string, unknown> }> }).projects ?? {};
    return Object.entries(projects)
      .filter(([, project]) => project?.mcpServers && Object.prototype.hasOwnProperty.call(project.mcpServers, name))
      .map(([folder]) => folder);
  } catch {
    return [];
  }
}

/** What to do after a write, per host. */
function nextStep(host: Host, input: SetupInput, global: boolean, rootFile = false): string {
  switch (host) {
    case "claude-desktop":
      return `Quit Claude Desktop fully and reopen it. Claude Desktop is an MCP Apps host, so the dashboard views should draw in the chat.${input.platform === "linux" ? " Claude Desktop for Linux is a beta (Ubuntu 22.04+ and Debian 12+)." : ""}`;
    case "vscode":
      if (rootFile) {
        return [
          `Open ${input.project} in VS Code (a trusted workspace). VS Code reads an existing workspace-root .mcp.json; its guided setup for the file is behind the experimental setting chat.mcp.workspaceRootConfig.enabled.`,
          "VS Code is an MCP Apps host, so the dashboard views should draw in the chat when the setting chat.mcp.apps.enabled is on (MCP Apps are experimental in VS Code).",
          "Claude Code and GitHub Copilot CLI read this .mcp.json too, so they start FounderKit for this project as well (Claude Code asks you to approve a project server once); there the tools answer in text.",
        ].join("\n");
      }
      return `Open ${input.project} in VS Code, press Start above the founderkit entry in .vscode/mcp.json, then use the Chat view in Agent mode. VS Code is an MCP Apps host, so the dashboard views should draw in the chat when the setting chat.mcp.apps.enabled is on (MCP Apps are experimental in VS Code).`;
    case "cursor":
      return global ? "Restart Cursor. The tools answer in text there." : `Open ${input.project} in Cursor. The tools answer in text there.`;
    case "opencode":
      return [
        `${global ? "Start opencode in your project" : `Start opencode in ${input.project}`} (opencode mcp list shows the server).`,
        "OpenCode's terminal does not draw MCP Apps views, so the dashboard views do not draw there: the tools still answer in text.",
        "(OpenCode 2's desktop app draws MCP Apps behind its experimental mcp_apps flag; not tried with FounderKit.)",
      ].join("\n");
    case "cline":
      return [
        "Cline watches the file and picks the change up: open Cline's MCP Servers panel (the server icon at the top of its chat) to see founderkit. FounderKit is not tied to a project, so it works in any folder.",
        "Cline asks before it runs an MCP tool unless you turned auto-approve on for it.",
        "Cline's chat does not draw MCP Apps views (its VS Code extension never reads ui:// resources, in 3.88.1 and 4.1.30), so the dashboard views do not draw there:",
        "the tools still answer in text.",
      ].join("\n");
    case "roo":
      return [
        ...(global ? [] : [`That is the project file Roo Code reads when ${input.project} is the folder it has open (its "Edit Project MCP" button opens it); it wins over the global file for a server of the same name.`]),
        "Roo Code watches the file and picks the change up: open its MCP view (the server icon at the top of its pane) to see founderkit. FounderKit is not tied to a project, so it works in any folder.",
        "Roo asks before it runs an MCP tool unless you list the tool under alwaysAllow.",
        "Roo Code's chat does not draw MCP Apps views (v3.54.0 never reads ui:// resources), so the dashboard views do not draw there:",
        "the tools still answer in text.",
      ].join("\n");
    case "kilo":
      return [
        `${global ? "Start Kilo Code in any folder" : `Start Kilo Code (the extension or kilo) in ${input.project}`} (kilo mcp list shows the server).`,
        "Kilo Code does not draw MCP Apps views (v7.10.0 never reads ui:// resources into its chat), so the dashboard views do not draw there:",
        "the tools still answer in text.",
      ].join("\n");
    case "zed":
      return [
        ...(global
          ? ["That is Zed's user settings file: it applies to every project (FounderKit is not tied to one)."]
          : [`That is the project's .zed/settings.json. Zed starts no server from it until the worktree is trusted: open ${input.project} in Zed and trust it`, "(the shield icon in the title bar, or the workspace::ToggleWorktreeSecurity action)."]),
        `Zed watches its settings and picks the change up: open the Agent panel's settings (agent: open settings, "MCP Servers") to see founderkit, then ask the agent to "show my founder dashboard".`,
        "If you use a custom agent profile, turn its tools on there (docs: a profile lists the tools of each MCP server).",
        "Zed does not draw MCP Apps views (its MCP client, v1.33.0, never reads ui:// resources), so the dashboard views do not draw there:",
        "the tools still answer in text.",
      ].join("\n");
    case "continue":
      return [
        global
          ? "That is the block file in Continue's global folder: it applies to every project (FounderKit is not tied to one)."
          : `That is the project's .continue/mcpServers/${SERVER_NAME}.yaml, read when ${input.project} is the workspace folder open in the window.`,
        `Continue should pick the file up by itself (its config watcher covers .yaml files under .continue); if it does not, reload the window. Switch the chat to Agent mode (MCP tools work only there) and ask it to "show my founder dashboard"; Continue asks before it runs a tool unless you allow it.`,
        "Continue's chat view (v1.5.45 and the v2.1.0 extension, as read in its source; not run with FounderKit) renders MCP Apps views in a sandboxed frame, so the dashboard views should draw in the chat.",
        `The cn command line reads ~/.continue/config.yaml and not these folders: add the same entry under mcpServers there to use FounderKit from cn (founderkit setup prints it).`,
      ].join("\n");
    case "goose":
      return [
        "That is Goose's user config: it applies to every project (FounderKit is not tied to one).",
        `Goose reads config.yaml when a session starts: start a new session (goose session, or a new chat in Goose Desktop); Goose Desktop's Extensions screen and goose info -v list ${SERVER_NAME}.`,
        `Then ask it to "show my founder dashboard". Goose Desktop renders MCP Apps views (since 1.19, from its source; not run with FounderKit), so the dashboard views should draw there;`,
        "the Goose CLI is a terminal and does not: its tools answer in text.",
        "Goose rewrites config.yaml (without comments) whenever you change an extension in its own screens; the entry survives that.",
      ].join("\n");
    case "qwen":
      return [
        "That is Qwen Code's user settings: it applies to every project (FounderKit is not tied to one).",
        `Start qwen in a trusted folder (Qwen Code connects no MCP server in an untrusted one); /mcp or qwen mcp list shows ${SERVER_NAME}. Then ask it to "show my founder dashboard".`,
        "Qwen Code's Web Shell (the browser UI of qwen serve, also in the Qwen Code desktop app) renders MCP Apps views (read in its source, v0.30.9; not run with FounderKit), so the dashboard views should draw in its chat there;",
        "the qwen terminal does not: its tools answer in text.",
      ].join("\n");
    case "crush":
      return [
        "That is Crush's global JSON config: it applies to every project (FounderKit is not tied to one). A crushrc of yours beside it still wins on any key it sets.",
        `Start crush in any folder; its sidebar lists ${SERVER_NAME} under MCPs. Then ask it to "show my founder dashboard".`,
        "Crush is a terminal and draws no MCP Apps views, so the dashboard views do not draw there:",
        "its tools answer in text.",
      ].join("\n");
    case "kimi":
      return [
        "That is Kimi CLI's MCP file: it applies to every project (FounderKit is not tied to one).",
        `Start kimi in any folder; kimi mcp list shows ${SERVER_NAME} (kimi mcp test ${SERVER_NAME} tries it). Then ask it to "show my founder dashboard".`,
        "No Kimi CLI front end (the terminal, kimi web, an editor over ACP) draws MCP Apps views, so the dashboard views do not draw there:",
        "its tools answer in text.",
      ].join("\n");
    case "copilot":
      return [
        "Start copilot (any folder: the server starts in the folder you run it in); /mcp lists the servers, /mcp reload picks up a change in a running session.",
        "Copilot CLI is a terminal, so the dashboard views do not draw there: the tools still answer in text.",
      ].join("\n");
    default:
      return `Start ${HOST_NAMES[host]} (restart it if it is running). The tools answer in text there.`;
  }
}

const ROO_EDITOR_NAMES: Record<RooEditor, string> = { code: "VS Code", insiders: "VS Code Insiders", vscodium: "VSCodium", cursor: "Cursor", windsurf: "Windsurf" };
const CLINE_EDITOR_NAMES: Record<Exclude<ClineEditor, "shared">, string> = { code: "VS Code", insiders: "VS Code Insiders", vscodium: "VSCodium", cursor: "Cursor", windsurf: "Windsurf" };

/** True when an OpenCode file (JSONC) has `mcp.servers.founderkit`, OpenCode 2's own form. */
export function openCodeServersEntry(text: string, name = SERVER_NAME): boolean {
  try {
    const mcp = (parseJson(text, true, true).value as { mcp?: { servers?: unknown } }).mcp;
    const servers = mcp?.servers;
    return !!servers && typeof servers === "object" && !Array.isArray(servers) && Object.prototype.hasOwnProperty.call(servers, name);
  } catch {
    return false;
  }
}

/** `setup --write` / `--remove`. Returns the exit code. */
export async function runSetupWrite(run: SetupWriteRun): Promise<number> {
  const { host, action, out } = run;
  const label = HOST_NAMES[host];
  const say = (line = "") => out(`${line}\n`);
  const rerun = run.rerun ?? "founderkit";
  const platformPath = run.input.platform === "win32" ? path.win32 : path.posix;
  if (host === "cline") {
    const problem = clineEnvProblem(platformPath, run.env);
    if (problem) {
      say(`${problem} Nothing changed.`);
      return 1;
    }
  }
  if (host === "continue" && run.global) {
    const problem = continueEnvProblem(platformPath, run.env);
    if (problem) {
      say(`${problem} Nothing changed.`);
      return 1;
    }
  }
  if (host === "roo" && run.editor === "shared") {
    say("--editor shared is Cline's own file. Roo Code keeps its settings in the editor's storage: use --editor code, insiders, vscodium, cursor or windsurf. Nothing changed.");
    return 1;
  }
  // --remove looks for the file that has the entry; --write for the one Cline (or Roo Code's user file, or Kilo's project or user file) is read from.
  const hasEntry = (file: string) => {
    try {
      return fs.statSync(file).isFile() && fs.readFileSync(file, "utf8").includes(`"${SERVER_NAME}"`);
    } catch {
      return false;
    }
  };
  const t = target(host, run.input, {
    home: run.home,
    env: run.env,
    global: run.global,
    ...(run.vscodeFile ? { vscodeFile: run.vscodeFile } : {}),
    ...(run.editor ? { editor: run.editor } : {}),
    ...((host === "cline" || host === "roo" || host === "kilo") && action === "remove" ? { exists: hasEntry } : {}),
  });
  const rootFile = host === "vscode" && run.vscodeFile === "root";

  // Cline expands ${env:NAME} in a server's command and arguments.
  if (action === "write" && host === "cline" && [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args].some((word) => word.includes("${env:"))) {
    say("Cline reads ${env:NAME} in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.");
    say(`Move or copy FounderKit to a folder without that in its path, or add the entry by hand (${rerun} setup prints it).`);
    return 1;
  }

  // Roo Code expands ${env:NAME} and ${workspaceFolder} over the whole entry; Kilo substitutes {env:NAME} and {file:path} in the config text;
  // Continue reads ${{ ... }} in a block file as a template.
  const expands = host === "roo" ? ["${env:", "${workspaceFolder}"] : host === "kilo" ? ["{env:", "{file:"] : host === "continue" ? ["${{"] : [];
  if (action === "write" && expands.some((pattern) => JSON.stringify(t.entry).includes(pattern))) {
    say(`${host === "roo" ? "Roo Code reads ${env:NAME} and ${workspaceFolder} in a server's entry" : host === "continue" ? "Continue reads ${{ ... }} in a block file as a template (a secret or an input)" : "Kilo Code reads {env:NAME} and {file:path} in its config"} as a variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.`);
    say(`Move or copy FounderKit to a folder without that in its path, or add the entry by hand (${rerun} setup prints it).`);
    return 1;
  }

  // Copilot CLI and the project's .mcp.json expand $NAME / ${NAME} in the command and arguments.
  if (action === "write" && (host === "copilot" || rootFile)) {
    const words = [(t.entry as StdioEntry).command, ...(t.entry as StdioEntry).args];
    if (words.some((word) => word.includes("$"))) {
      say(`${rootFile ? "The project's .mcp.json" : label} reads $ in a server's command and arguments as an environment variable, and a path here has one, so the entry would start the wrong thing. Nothing changed.`);
      say(`Move or copy FounderKit to a folder without a $ in its path, or add the entry by hand (${rerun} setup prints it).`);
      return 1;
    }
  }

  if (host === "codex" && run.env.CODEX_HOME && !fs.existsSync(run.env.CODEX_HOME)) {
    say(`CODEX_HOME is ${run.env.CODEX_HOME}, which does not exist (Codex refuses it too). Nothing changed.`);
    return 1;
  }
  let edit: Edit;
  let original: string | null;
  try {
    if (fs.existsSync(t.file) && !fs.statSync(t.file).isFile()) throw new ConfigError("not a file.");
    original = readConfig(t.file);
    if (t.format === "toml") edit = action === "write" ? planToml(original, t.entry as StdioEntry) : removeToml(original);
    else if (t.format === "goose-yaml") {
      // Goose's first run (provider, default extensions) looks for config.yaml: a file made here with only this entry could stand in for it.
      if (action === "write" && original === null) throw new ConfigError("does not exist. Goose has not been set up on this machine: run goose configure (or start Goose Desktop) once, then run this again. This does not create the file.");
      try {
        edit = action === "write" ? planGooseConfig(original, t.entry as StdioEntry) : removeGooseConfig(original);
      } catch (error) {
        if (error instanceof YamlError) throw new ConfigError(error.message);
        throw error;
      }
    } else if (t.format === "yaml") edit = action === "write" ? planYaml(original, t.entry as StdioEntry) : removeYaml(original);
    else {
      const options = { comments: t.comments, key: t.key, trailingCommas: t.trailingCommas, ...(t.keep ? { keep: t.keep } : {}) };
      edit = action === "write" ? planJson(original, t.entry, options) : removeJson(original, options);
    }
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    say(`${label}'s config ${t.file}: ${error.message}`);
    say(`Nothing changed. Fix the file (or move it aside) and run this again, or add the entry by hand (${rerun} setup prints it).`);
    return 1;
  }

  // OpenCode 2 keeps its own form, mcp.servers.founderkit, over this one: not ours to edit, but said.
  const shadow = host === "opencode" && original !== null && openCodeServersEntry(original);
  const shadowNote = () => {
    if (shadow) say(`${t.file} also has "mcp" > "servers" > "founderkit" (OpenCode 2's own form), which OpenCode 2 uses instead of this entry: delete that one by hand if it is old.`);
  };
  if (edit.status === "same") {
    say(`${label} already has this FounderKit entry in ${t.file}: nothing to change.`);
    shadowNote();
    return 0;
  }
  if (edit.status === "absent") {
    say(`${label}'s config ${original === null ? `(${t.file}) does not exist` : `${t.file} has no founderkit entry`}: nothing to remove.`);
    return 0;
  }

  const cli = host === "claude-code" ? run.claude.find(run.env, run.input.platform) : null;
  const json = JSON.stringify(t.entry);
  const commands: string[][] = [];
  if (cli) {
    const exists = edit.status === "update" || edit.status === "remove";
    if (exists) commands.push(["mcp", "remove", "--scope", "user", SERVER_NAME]);
    if (action === "write") commands.push(["mcp", "add-json", "--scope", "user", SERVER_NAME, json]);
  }

  const verb = { add: "Add", update: "Update", remove: "Remove" }[edit.status as "add" | "update" | "remove"];
  const rooAuto = host === "roo" && run.global && !run.editor;
  say(`${verb} the founderkit entry ${action === "remove" ? "from" : "in"} ${label}'s config: ${t.file}`);
  if (action === "write" && rooAuto && original === null) say("No Roo Code settings file was found in the storage of VS Code, VS Code Insiders, VSCodium, Cursor or Windsurf, so this is VS Code's (--editor says which editor).");
  if (cli) say(`Claude Code's own command makes the change (${commands.map((c) => `claude ${c.slice(0, 5).join(" ")}`).join(", then ")}); it may also add its own bookkeeping to the file.`);
  say();
  out(unifiedDiff(original, edit.text, t.file));
  say();

  if (!run.yes) {
    if (!run.confirm) {
      say("Nothing written: this is not a terminal, so there is no one to ask. Run it again with --yes to write the change above.");
      return 1;
    }
    if (!(await run.confirm(`Write this change to ${t.file}? [y/N] `))) {
      say("Nothing changed.");
      return 0;
    }
  }

  const copy = original === null ? null : backup(t.file, (run.now ?? (() => new Date()))());
  if (copy) say(`Backed up the original to ${copy}`);

  if (cli) {
    for (const args of commands) {
      const result = run.claude.run(cli, args, run.env);
      if (result.status !== 0) {
        say(`claude ${args.slice(0, 5).join(" ")} failed (exit ${result.status ?? "signal"}): ${(result.stderr || result.stdout).trim()}`);
        if (copy) say(`The original is in ${copy}.`);
        return 1;
      }
    }
    // Claude Code wrote the file: check it holds what was shown.
    try {
      const now = readConfig(t.file);
      const after = action === "write" ? planJson(now, t.entry) : removeJson(now);
      if (after.status !== (action === "write" ? "same" : "absent")) throw new ConfigError("the entry is not as expected");
    } catch {
      say(`Claude Code's command finished, but ${t.file} does not hold the change shown above.${copy ? ` The original is in ${copy}.` : ""}`);
      return 1;
    }
  } else if (host === "continue" && action === "remove") {
    // Continue's block file is ours: removing the entry removes the file (the backup has it).
    fs.rmSync(t.file);
  } else {
    // Copilot CLI keeps its file private (mode 0600); a file made here is too.
    writeAtomic(t.file, edit.text, host === "copilot" ? 0o600 : undefined);
  }

  if (action === "remove") {
    say(`Removed FounderKit from ${label} (${t.file}).`);
    if (host === "roo" && run.global) {
      const files = rooFiles(platformPath, run.input.platform, run.home, run.env);
      for (const [editor, file] of Object.entries(files).filter(([, file]) => file !== t.file && hasEntry(file))) say(`${file} has a founderkit entry too: run this again with --editor ${editor} to take it out.`);
    }
    if (host === "cline") {
      const files = clineFiles(platformPath, run.input.platform, run.home, run.env);
      const others = [["shared", files.shared] as const, ...Object.entries(files.editors)].filter(([, file]) => file !== t.file && hasEntry(file));
      for (const [editor, file] of others) say(`${file} has a founderkit entry too: run this again with --editor ${editor} to take it out.`);
    }
    return 0;
  }
  say(`Done: ${label} starts FounderKit from ${t.file}.`);
  shadowNote();
  if (host === "claude-code") {
    const local = localClaudeEntries(cli ? readConfig(t.file) : edit.text, SERVER_NAME);
    if (local.length > 0) {
      say(`Claude Code also has a founderkit entry for ${local.length === 1 ? "this folder" : "these folders"} (local scope), which wins there:`);
      for (const folder of local) say(`  ${folder}  (remove it there with: claude mcp remove --scope local founderkit)`);
    }
    if (!cli) say("The claude command was not found, so the file was edited directly.");
  }
  say(nextStep(host, run.input, run.global, rootFile));
  if (host === "roo" && run.global) {
    const files = rooFiles(platformPath, run.input.platform, run.home, run.env);
    const editor = (Object.entries(files).find(([, file]) => file === t.file)?.[0] ?? "code") as RooEditor;
    say(`That is Roo Code's global settings file in ${ROO_EDITOR_NAMES[editor]}'s storage (Roo's "Edit Global MCP" button opens it); it applies to every project. A .roo/mcp.json with a founderkit entry in a project wins there.`);
    for (const [other, file] of Object.entries(files).filter(([, file]) => file !== t.file && fs.existsSync(file))) say(`${file} exists too: run this again with --editor ${other} to write it as well.`);
    say("If you set roo-cline.customStoragePath in VS Code, Roo keeps this file under that folder's settings/ instead: this did not read that setting.");
  }
  if (host === "cline") {
    const files = clineFiles(platformPath, run.input.platform, run.home, run.env);
    const editor = Object.entries(files.editors).find(([, file]) => file === t.file)?.[0] as Exclude<ClineEditor, "shared"> | undefined;
    if (!editor) {
      say("That is the settings file Cline 4.x reads (the VS Code extension, its CLI and JetBrains share it). Cline 3.x reads the extension's own file instead:");
      say(`run this again with --editor code (or insiders, vscodium, cursor, windsurf) to write ${files.editors.code}.`);
    } else {
      say(`That is Cline 3.x's file in ${CLINE_EDITOR_NAMES[editor]}'s storage. Cline 4.x reads ${files.shared} instead (it copies the 3.x file's servers once, at the upgrade, and never again):`);
      say("if you are on 4.x, run this again with --editor shared.");
    }
  }
  return 0;
}
