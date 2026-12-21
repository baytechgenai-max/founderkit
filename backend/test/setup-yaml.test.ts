// Goose's config.yaml, edited as text by setup-yaml.ts (setup --write goose / --remove goose). Pure text in,
// text out: no file is read or written and Goose is never started. The YAML samples are hand-written the way
// Goose writes (serde_yaml: sequences at the key's indent, `envs: {}`) and the way its docs show (flow lists),
// from tag v1.64.0 of github.com/block/goose. Ported from Vibe Atlas's setup-write-goose.test.ts (same owner).
import { describe, expect, test } from 'vitest';
import { planGooseConfig, removeGooseConfig, YamlError } from '../src/setup-yaml';

const SERVER = { command: '/opt/node/bin/node', args: ['/src/founderkit/backend/dist/index.js'] };

/** What Goose writes for a config with a provider and its default extension. */
const GOOSE_FILE = `GOOSE_PROVIDER: anthropic
GOOSE_MODEL: claude-sonnet-4
GOOSE_MODE: auto
extensions:
  developer:
    bundled: true
    enabled: true
    name: developer
    timeout: 300
    type: builtin
  filesystem:
    enabled: false
    type: stdio
    name: filesystem
    description: ''
    cmd: npx
    args:
    - -y
    - '@modelcontextprotocol/server-filesystem'
    - /tmp
    envs: {}
    env_keys: []
    timeout: 300
    bundled: null
GOOSE_CLI_MIN_PRIORITY: 0.2
`;

/** The same, by hand: comments, flow lists, quotes. */
const HAND_FILE = `# my goose settings
GOOSE_PROVIDER: "openai"   # not the default
extensions:
  # the built-in one
  developer: {type: builtin, name: developer, enabled: true}

  notes:
    type: stdio
    name: notes
    enabled: true
    cmd: uvx
    args: ["notes-mcp", "--port", "9"]   # keep
    envs:
      TOKEN: "x # y"
    timeout: 120
# trailing comment
GOOSE_MODE: smart_approve
`;

describe('setup --write goose: the YAML edit', () => {
  test('a Goose-written file: the entry goes in the extensions block; everything else keeps its bytes; remove gives the file back', () => {
    const added = planGooseConfig(GOOSE_FILE, SERVER);
    expect(added.status).toBe('add');
    expect(added.text).toContain(`    envs: {}\n    env_keys: []\n    timeout: 300\n    bundled: null\n  founderkit:\n    name: founderkit\n    type: stdio\n    enabled: true\n`);
    expect(added.text).toContain(`    cmd: ${JSON.stringify(SERVER.command)}\n    args: ${JSON.stringify(SERVER.args)}\n    timeout: 300\nGOOSE_CLI_MIN_PRIORITY: 0.2\n`);
    expect(added.text.startsWith(GOOSE_FILE.slice(0, GOOSE_FILE.indexOf('GOOSE_CLI_MIN_PRIORITY')))).toBe(true);
    expect(planGooseConfig(added.text, SERVER).status).toBe('same');
    const removed = removeGooseConfig(added.text);
    expect(removed.status).toBe('remove');
    expect(removed.text).toBe(GOOSE_FILE);
    expect(removeGooseConfig(GOOSE_FILE).status).toBe('absent');
  });

  test('a hand-written file: comments, flow-style entries, quotes and blank lines stay; the PATH goes in envs', () => {
    const added = planGooseConfig(HAND_FILE, { ...SERVER, env: { PATH: '/x:/y' } });
    expect(added.status).toBe('add');
    for (const kept of ['# my goose settings', `GOOSE_PROVIDER: "openai"   # not the default`, '  # the built-in one', '  developer: {type: builtin, name: developer, enabled: true}\n\n  notes:', `    args: ["notes-mcp", "--port", "9"]   # keep`, `      TOKEN: "x # y"`, '# trailing comment\nGOOSE_MODE: smart_approve\n']) {
      expect(added.text).toContain(kept);
    }
    expect(added.text).toContain(`    envs: {"PATH": "/x:/y"}\n`);
    expect(planGooseConfig(added.text, { ...SERVER, env: { PATH: '/x:/y' } }).status).toBe('same');
    expect(planGooseConfig(added.text, SERVER).status).toBe('update');
    expect(removeGooseConfig(added.text).text).toBe(HAND_FILE);
  });

  test("a moved clone updates the entry; the user's enabled, timeout, description and display_name stay", () => {
    const edited = planGooseConfig(GOOSE_FILE, SERVER)
      .text.replace('    enabled: true\n    description', '    enabled: false\n    description')
      .replace(/description: ".*"/, "description: 'mine'")
      .replace('    timeout: 300\nGOOSE_CLI', '    timeout: 45\n    display_name: Founder\nGOOSE_CLI');
    expect(planGooseConfig(edited, SERVER).status).toBe('same');
    const moved = planGooseConfig(edited, { command: 'node', args: ['/moved/backend/dist/index.js'] });
    expect(moved.status).toBe('update');
    expect(moved.text).toContain(`    cmd: "node"\n`);
    expect(moved.text).toContain(`    enabled: false\n    description: 'mine'\n`);
    expect(moved.text).toContain(`    timeout: 45\n    display_name: Founder\nGOOSE_CLI_MIN_PRIORITY`);
    expect(moved.text).not.toContain(SERVER.args[0]);
    expect(moved.text.slice(0, moved.text.indexOf('  founderkit:'))).toBe(GOOSE_FILE.slice(0, GOOSE_FILE.indexOf('GOOSE_CLI')));
  });

  test('an old entry in another shape (block list, env alias, a missing enabled) is compared by meaning', () => {
    const same = `extensions:\n  founderkit:\n    enabled: true\n    type: stdio\n    name: founderkit\n    cmd: ${SERVER.command}\n    args:\n    - ${SERVER.args[0]}\n    env: {}\n    env_keys: []\n    timeout: 300\n    bundled: null\n`;
    expect(planGooseConfig(same, SERVER).status).toBe('same');
    // Goose skips an entry with no `enabled`: it is updated.
    expect(planGooseConfig(same.replace('    enabled: true\n', ''), SERVER).status).toBe('update');
    // A cwd of the user's is not ours to keep: replaced, and the diff shows it.
    expect(planGooseConfig(`${same}    cwd: /elsewhere\n`, SERVER).text).not.toContain('cwd');
    expect(planGooseConfig(same.replace('cmd: ', 'cmd: x'), SERVER).status).toBe('update');
  });

  test('extensions as {}, null or empty, a missing key, an empty file, and no final newline', () => {
    const cases: [string, string][] = [
      ['extensions: {}\nfoo: 1\n', 'foo: 1\n'],
      ['extensions:\n', ''],
      ['extensions: # none\n# c\nx: 1', '# c\nx: 1'],
      ['foo: 1', ''],
      ['', ''],
      ['foo: 1\nextensions:\n  a:\n    enabled: true', ''],
    ];
    for (const [before, tail] of cases) {
      const added = planGooseConfig(before, SERVER);
      expect(added.status, before).toBe('add');
      expect(added.text).toContain('founderkit:');
      expect(added.text.endsWith(tail), before).toBe(true);
      const removed = removeGooseConfig(added.text);
      expect(removed.status).toBe('remove');
      expect(planGooseConfig(removed.text, SERVER).text.trimEnd()).toBe(added.text.trimEnd());
    }
    // The only entry out: Goose's own `extensions: {}`.
    expect(removeGooseConfig(planGooseConfig('extensions: {}\nfoo: 1\n', SERVER).text).text).toBe('extensions: {}\nfoo: 1\n');
  });

  test('CRLF files keep their line ends; a BOM stays', () => {
    const crlf = GOOSE_FILE.replace(/\n/g, '\r\n');
    const added = planGooseConfig(crlf, SERVER);
    expect(added.text.replace(/\r\n/g, '')).not.toContain('\n');
    expect(removeGooseConfig(added.text).text).toBe(crlf);
    const bom = `\uFEFF${GOOSE_FILE}`;
    expect(planGooseConfig(bom, SERVER).text.startsWith('\uFEFFGOOSE_PROVIDER')).toBe(true);
    expect(removeGooseConfig(planGooseConfig(bom, SERVER).text).text).toBe(bom);
  });

  test('entries at another indent, and other entries named like ours, are left alone; a quoted key is ours', () => {
    const four = `extensions:\n    developer:\n        enabled: true\n        type: builtin\n        name: developer\n    "founderkit-old":\n        enabled: true\n`;
    const added = planGooseConfig(four, SERVER);
    expect(added.text).toContain(`    founderkit:\n      name: founderkit\n`);
    expect(removeGooseConfig(added.text).text).toBe(four);
    const quoted = planGooseConfig(`extensions:\n  "founderkit":\n    enabled: true\n    type: stdio\n    cmd: old\n    args: []\n`, SERVER);
    expect(quoted.status).toBe('update');
    expect(quoted.text.match(/founderkit:/g)).toHaveLength(1);
  });

  test('what it does not edit it refuses, with the reason, and the caller writes nothing', () => {
    const cases: [string, RegExp][] = [
      ['extensions:\n\tfoo: 1\n', /tab/],
      ['---\na: 1\n---\nb: 2\n', /several YAML documents/],
      ['a: 1\n...\n', /end marker/],
      ['%YAML 1.2\n---\na: 1\n', /directive/],
      ['{a: 1}\n', /not a plain "key: value"/],
      ['- a\n- b\n', /not a plain "key: value"/],
      ['  a: 1\n', /starts the file indented/],
      ['extensions: {}\nextensions: {}\n', /twice/],
      ['extensions: [a]\n', /not as a block of entries/],
      ['extensions: *x\n', /not as a block/],
      ['extensions: {a: 1}\n', /not as a block of entries/],
      ['extensions:\n  founderkit: {type: stdio}\n', /inline/],
      ['extensions:\n  founderkit:\n    type: stdio\n    args: |\n      x\n', /block scalar/],
      ['extensions:\n  founderkit: &a\n    type: stdio\n', /inline|anchor/],
      ['extensions:\n  founderkit:\n    cmd: *a\n', /anchor, alias or tag/],
      ['extensions:\n  founderkit:\n    cmd: node\n    args: [a,\n      b]\n', /several lines|does not end/],
      ['extensions:\n  founderkit:\n    cmd: node\n  founderkit:\n    cmd: x\n', /twice/],
      ['extensions:\n  a:\n    x: 1\n b: 2\n', /indented less/],
      ['extensions:\n  a:\n    x: 1\n  - b\n', /not an "entry:" line/],
    ];
    for (const [text, why] of cases) {
      expect(() => planGooseConfig(text, SERVER), text).toThrow(YamlError);
      expect(() => planGooseConfig(text, SERVER), text).toThrow(why);
      expect(() => removeGooseConfig(text), text).toThrow(YamlError);
    }
    expect(() => planGooseConfig(null, SERVER)).toThrow(/does not exist/);
    expect(removeGooseConfig(null)).toEqual({ status: 'absent', text: '' });
  });
});
