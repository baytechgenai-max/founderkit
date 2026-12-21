// `founderkit setup ...`, or `node backend/dist/index.js setup ...` from a clone (index.ts hands over
// before anything else runs): prints the config for every chat app (setup.ts), or writes / removes
// it for one (setup-write.ts). The real terminal, environment and `claude` CLI are wired here; tests
// pass their own. Adapted from TripCanvas's setup-main.ts (same owner).
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { homeDir, parseSetupArgs, setupInput, setupText, shellQuote, SETUP_USAGE, type SetupInput } from './setup';
import { findOnPath, runSetupWrite, type ClaudeCli } from './setup-write';

export interface SetupIo {
  env: Record<string, string | undefined>;
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** null when there is no terminal to ask in. */
  confirm: ((question: string) => Promise<boolean>) | null;
  claude: ClaudeCli;
  /** Overrides what setupInput finds (tests). */
  input?: SetupInput;
  now?: () => Date;
}

const realClaude: ClaudeCli = {
  find: (env, platform) => findOnPath('claude', env, platform),
  run: (exe, args, env) => {
    const r = spawnSync(exe, args, { env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
    return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? (r.error ? r.error.message : '') };
  },
};

async function askInTerminal(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim());
  } finally {
    rl.close();
  }
}

export function realIo(): SetupIo {
  return {
    env: process.env,
    cwd: process.cwd(),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    confirm: process.stdin.isTTY && process.stdout.isTTY ? askInTerminal : null,
    claude: realClaude,
  };
}

/** Runs `setup <args>` for the server bundle at `script`. Returns the exit code. */
export async function setupMain(args: string[], script: string, io: SetupIo = realIo()): Promise<number> {
  let parsed;
  try {
    parsed = parseSetupArgs(args);
  } catch (error) {
    io.err(`founderkit setup: ${(error as Error).message}\n\n${SETUP_USAGE}\n`);
    return 2;
  }
  if (parsed.action === 'help') {
    io.out(`${SETUP_USAGE}\n`);
    return 0;
  }
  const input = io.input ?? setupInput(script, parsed.folder ?? io.cwd, io.env);
  const home = homeDir(io.env, input.platform);
  if (parsed.action === 'print') {
    io.out(setupText(input, { home, env: io.env }));
    return 0;
  }
  const rerun = (input.npx ? [input.platform === 'win32' ? 'npx' : input.npx.npx, '-y', input.npx.spec] : [input.node, input.script]).map((a) => shellQuote(a, input.platform)).join(' ');
  return runSetupWrite({
    action: parsed.action,
    host: parsed.host!,
    yes: parsed.yes,
    global: parsed.global,
    ...(parsed.vscodeFile ? { vscodeFile: parsed.vscodeFile } : {}),
    ...(parsed.editor ? { editor: parsed.editor } : {}),
    input,
    home,
    env: io.env,
    confirm: io.confirm,
    out: io.out,
    claude: io.claude,
    rerun,
    ...(io.now ? { now: io.now } : {}),
  });
}
