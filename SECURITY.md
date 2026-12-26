# Security

## What FounderKit can touch

The server reads and writes one data file, `<workspace>/workspace.json`, with `<workspace>` defaulting to
`~/.founderkit` and overridable through `FOUNDERKIT_HOME`. Next to it, and nowhere else, it may create a
short-lived temporary file for each atomic write, `workspace.json.lock` while a save is in progress (so two chats
cannot overwrite each other), and `workspace.json.corrupt-<timestamp>` when a save finds the file could not be read
(reads write nothing). All are
created with owner-only permissions except the corrupt backup, which keeps the original file's. It makes no outbound network requests. The view makes
no network requests either; it talks to the host and the server only through MCP messages.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: the repository's Security tab, then "Report a vulnerability". Please do
not open a public issue for an exploit.

## Deployment notes

- The HTTP transport binds to `127.0.0.1`, rejects requests whose `Host` header is not local (unless you pass
  `--allowed-hosts` for a tunnel you control), and accepts cross-origin browser requests only from local or
  `--allowed-hosts` origins: a request with another `Origin` gets `403` with no CORS headers, so a web page you
  visit cannot call the local server. Requests without an `Origin` header (non-browser clients such as Claude on
  the web or ChatGPT through a tunnel) are allowed. Request bodies are capped at 4 MiB (`413`), headers must
  arrive within 30 s and the whole request within 120 s (`408`). It has **no authentication**. Do not expose it
  to an untrusted network without a proxy that adds authentication.
- The Docker image runs as the unprivileged `node` user with the workspace on a volume. The compose file publishes
  the port on `127.0.0.1` only.
- Tool arguments coming from a model are validated with zod before anything is written. Workspace contents are
  treated as data: strings are escaped before they reach the view's HTML.
- Your numbers are sent to whichever AI host you connect, under that host's data policy. FounderKit itself does
  not transmit them anywhere.
