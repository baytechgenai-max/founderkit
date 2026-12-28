/**
 * FounderKit web demo: a static page that plays the part of an AI chat host.
 *
 * Everything runs in the visitor's browser. The real FounderKit MCP server
 * (backend/src/server.ts, with the real Store from backend/src/store.ts) runs in this page
 * over an in-memory MCP transport; Node's fs / os / path / crypto / process are replaced by
 * the small stand-ins in ./shims (see build.mjs). The workspace file is kept in the visitor's
 * localStorage. The real built view (frontend/dist/app.html) runs in a sandboxed iframe and
 * talks to this page through the MCP Apps AppBridge, exactly as it does inside a chat.
 *
 * Two workspaces, two modes: the fictional sample company (with the simulated assistant below) and the
 * visitor's own company ("Use my own company": starts blank, no assistant; they type the numbers and the
 * update's words in the view, export and import the workspace file). Each is its own Store folder, so
 * neither mode's reset touches the other. A shared link (#s=...) opens as a copy in memory, as before.
 * `?mode=own` (or `?mode=sample`) opens that mode from a link, whatever the visitor chose last.
 *
 * What is simulated: the assistant. The "Try asking" buttons map a canned question to the tool
 * call an assistant would make (for the investor update, the founder's words become its highlights,
 * lowlights and asks, as an assistant would write them); the reply's first sentence is built from the
 * tool's own text. Nothing calls a language model.
 */
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { decodeSnapshot, hasWords, workingDraft } from '@founderkit/core';
import { createFounderKitServer } from '../../backend/src/server';
import { currentMonth, emptyWorkspace, isoDate, repairWorkspace, Store } from '../../backend/src/store';
import { keepInMemoryOnly, resetDemoFiles } from './shims/fs.js';

/** The sample's Store folder: shown to the model as "Workspace file: ..."; it is the localStorage key prefix too. */
const SAMPLE_DIR = 'browser-localStorage';
/** The visitor's own company: a second Store folder, so the sample's reset never deletes it. */
const OWN_DIR = 'my-company';
/** Which workspace this page opens. Not under the files' prefix: it is a preference, not a workspace. */
const MODE_KEY = 'founderkit-mode';
const FLASH_KEY = 'founderkit-flash';

const $ = (id) => document.getElementById(id);
const iframe = $('view');
const chat = $('chat');
const ctxBox = $('model-context');

function bubble(kind, text, detail) {
  const el = document.createElement('div');
  el.className = `msg ${kind}`;
  const p = document.createElement('p');
  p.textContent = text;
  el.appendChild(p);
  if (detail) {
    const d = document.createElement('details');
    const s = document.createElement('summary');
    s.textContent = detail.summary;
    const pre = document.createElement('pre');
    pre.textContent = detail.body;
    d.append(s, pre);
    el.appendChild(d);
  }
  chat.appendChild(el);
  chat.scrollTop = chat.scrollHeight;
  return el;
}

/** Scrolls the chat box so `el` (the question just asked) is at its top: the question and the reply read from their start. */
function scrollChatTo(el) {
  chat.scrollTop += el.getBoundingClientRect().top - chat.getBoundingClientRect().top - 4;
}

// --- A shared read-only snapshot (#s=...) -------------------------------------------------
// The numbers are in the link after '#', which the browser never sends to the website. They are opened
// as a copy in memory: nothing is saved, and the visitor's own demo workspace in localStorage is untouched.

let shared = null;
let sharedError = null;
const hash = new URLSearchParams(location.hash.slice(1)).get('s');

const safely = (fn, fallback = null) => {
  try {
    return fn();
  } catch {
    return fallback; // Storage blocked (private mode settings).
  }
};
/** `?mode=own` / `?mode=sample` in the link; anything else is ignored. */
const asked = new URLSearchParams(location.search).get('mode');
const linkMode = asked === 'own' || asked === 'sample' ? asked : null;
/** A shared link always opens as its read-only copy; then the mode the link asks for; then the one the visitor chose last. */
const mode = hash ? 'sample' : (linkMode ?? (safely(() => localStorage.getItem(MODE_KEY)) === 'own' ? 'own' : 'sample'));
const own = mode === 'own';
// A link to the own company is remembered like the button (a blocked store still opens it, unsaved). A link to the
// sample does not forget the visitor's own choice: the next plain visit opens what they picked.
if (linkMode === 'own' && !hash) safely(() => localStorage.setItem(MODE_KEY, 'own'));
const STORE_DIR = own ? OWN_DIR : SAMPLE_DIR;
document.body.dataset.mode = mode;
$('mode-sample').setAttribute('aria-pressed', String(!own));
$('mode-own').setAttribute('aria-pressed', String(own));
$('sample-note').hidden = own;
$('try').hidden = own;
$('own-note').hidden = !own;
$('own').hidden = !own;
const ownStatus = (text) => {
  $('own-status').textContent = text;
};
const flash = safely(() => sessionStorage.getItem(FLASH_KEY));
if (flash && own) {
  ownStatus(flash);
  safely(() => sessionStorage.removeItem(FLASH_KEY));
}

/** The page's query string without `mode`. */
function searchWithoutMode() {
  const q = new URLSearchParams(location.search);
  q.delete('mode');
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** Opens the page again in `next` mode (a reload: one server and store per page). */
function switchTo(next, message) {
  const stored = safely(() => {
    if (next === 'own') localStorage.setItem(MODE_KEY, 'own');
    else localStorage.removeItem(MODE_KEY);
    return true;
  }, false);
  if (!stored && next === 'own') {
    const note = $('shared');
    note.hidden = false;
    note.textContent = 'This browser does not let this site store anything, so your own company could not be kept here. Allow site data for this page, or install FounderKit to keep the workspace in a file.';
    return;
  }
  if (message) safely(() => sessionStorage.setItem(FLASH_KEY, message));
  // A navigation, not a hash change: it also leaves a shared link (#s=) for the chosen workspace. A ?mode= of the
  // link that opened the page is dropped, or it would pick the mode again instead of the visitor's choice.
  location.replace(location.pathname + searchWithoutMode());
}
$('mode-sample').addEventListener('click', () => own && switchTo('sample'));
$('mode-own').addEventListener('click', () => (!own || hash) && switchTo('own'));

if (hash) {
  keepInMemoryOnly();
  try {
    shared = decodeSnapshot(hash);
  } catch (err) {
    sharedError = err?.message ?? String(err);
  }
}

// --- The real server, in this page -----------------------------------------------------

const store = new Store(STORE_DIR);
if (own && !safely(() => localStorage.getItem(`founderkit-demo:${STORE_DIR}/workspace.json`))) {
  // A founder's own company starts blank: none of the sample's numbers, nothing recorded as sent.
  await store.update((w) => {
    Object.assign(w, emptyWorkspace());
  });
}
if (!shared && !own) {
  // The demo is the sample company: a visitor's what-ifs explore it. In a real install a what-if on the
  // still-untouched sample starts blank (the sample's numbers must not leak into a founder's question),
  // so here the visitor's copy is marked as theirs from the start.
  const first = await store.load();
  if (first.isSample) {
    await store.update((w) => {
      w.isSample = false;
    });
  }
}
if (shared) {
  const ws = repairWorkspace({ version: 1, isSample: false, company: shared.company, runway: shared.runway, capTable: shared.capTable, metrics: shared.metrics, pipeline: { target: null, investors: [] } });
  await store.update((w) => {
    Object.assign(w, ws);
  });
}
if (hash) {
  const note = $('shared');
  note.hidden = false;
  note.textContent = shared
    ? `Shared snapshot: ${shared.company.name}'s numbers, from the link you opened. This copy is read-only in the sense that nothing is saved: edits last until you leave this page, and your own demo numbers are untouched. The investor pipeline is not part of a shared link.`
    : `This shared link could not be opened: ${sharedError} Showing the demo instead.`;
}
const server = createFounderKitServer({ store, html: async () => '' });
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
await server.connect(serverSide);
const client = new Client(
  { name: 'founderkit-web-demo', version: '0.1.0' },
  // Declares MCP Apps support, as an MCP Apps host does, so the server's text tells
  // the model the founder is looking at the interactive view.
  { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } } } },
);
await client.connect(clientSide);

// --- The view, through the MCP Apps bridge ----------------------------------------------

const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
// With a client, the bridge forwards the view's own tool calls (saves, reloads) to the server. With no assistant
// (own company) the host does not offer `message`, as a host that cannot take one; the view then hides its
// "ask the assistant" buttons and says to type instead.
const bridge = new AppBridge(
  client,
  { name: 'founderkit-web-demo', version: '0.1.0' },
  { openLinks: {}, serverTools: {}, logging: {}, updateModelContext: { text: {} }, ...(own ? {} : { message: { text: {} } }) },
  { hostContext: { theme: dark ? 'dark' : 'light', platform: 'web', displayMode: 'inline' } },
);
bridge.onsizechange = (params) => {
  if (params && params.height) iframe.style.height = `${Math.max(420, Math.ceil(params.height))}px`;
};
bridge.onupdatemodelcontext = async (params) => {
  const text = (params.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n').trim();
  if (text) ctxBox.textContent = text;
  return {};
};
bridge.onmessage = async (params) => {
  if (own) {
    ownStatus('There is no assistant in this mode: type the words into the view yourself. In a chat app this button asks your assistant; the sample company shows a simulated one.');
    return {};
  }
  const text = (params.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n').trim();
  bubble('user', text);
  bubble('assistant', 'In a real chat your assistant would answer this from the numbers above. This demo has no assistant, so try one of the questions below.');
  return {};
};
bridge.onopenlink = async ({ url }) => {
  if (/^https:\/\//.test(url)) window.open(url, '_blank', 'noopener');
  return {};
};
const initialized = new Promise((resolve) => {
  bridge.oninitialized = resolve;
});
await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
iframe.src = 'app.html';

/** Plays the assistant's part: call a model tool, then hand the result to the view. */
async function runTool(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  await bridge.sendToolInput({ arguments: args });
  await bridge.sendToolResult(result);
  return result;
}
const toolText = (result) => (result.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n').trim();

// --- "Try asking": canned questions and the tool call an assistant would make ------------

async function currentHires() {
  const state = await client.callTool({ name: 'fk_get_state', arguments: {} });
  return state.structuredContent?.workspace?.runway?.hires ?? [];
}

/** The "- " lines of a tool's text right after the line that starts with `heading`. */
function linesAfter(text, heading) {
  const all = text.split('\n');
  const i = all.findIndex((l) => l.startsWith(heading));
  if (i < 0) return [];
  const out = [];
  for (const l of all.slice(i + 1)) {
    if (!l.startsWith('- ')) break;
    out.push(l.slice(2));
  }
  return out;
}

/** The last update's goals and asks, from the tool's text ("- Goal 1: \"Ship SSO\": done (note)"). */
function followUps(text) {
  return linesAfter(text, 'Since the ')
    .map((l) => /^(Goal|Ask) \d+: "(.*)": (.*?)(?: \((.*)\))?$/.exec(l))
    .filter(Boolean)
    .map(([, kind, what, status, note]) => ({ kind, what, status, note }));
}
/** "Ship SSO" to "ship SSO" inside a sentence; "SSO for pilots" stays as it is. */
const lower = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

const PROMPTS = [
  { q: 'Show my founder dashboard.', run: () => ['founder_dashboard', {}] },
  {
    // The assistant opens the draft and asks what became of last month's goals and asks, quoting them.
    q: "Draft this month's investor update.",
    run: () => ['investor_update', {}],
    say: (text) => {
      const items = followUps(text);
      // This month's update is already recorded: the draft starts from it, so ask only what is still open.
      const recorded = /^The (.+?) update is already recorded as sent \((\d{4}-\d{2}-\d{2})\)/m.exec(text);
      if (recorded) {
        const open = items.filter((f) => f.status === 'no status yet').map((f) => lower(f.what));
        return [
          `Your ${recorded[1]} update is already recorded (${recorded[2]}), so I opened the draft from it: your words and what became of last month's goals and asks are already in.`,
          open.length ? `Still without a status: ${open.join('; ')}. What became of ${open.length === 1 ? 'it' : 'them'}?` : '',
          'Anything you want to change before you send it again?',
        ]
          .filter(Boolean)
          .join(' ');
      }
      const goals = items.filter((f) => f.kind === 'Goal').map((f) => f.what);
      const asks = items.filter((f) => f.kind === 'Ask').map((f) => f.what);
      if (!items.length) return 'I opened the draft with your numbers. How did the month go, what will you do next, and what do you need from investors?';
      return [
        `I opened the draft with your numbers. Last month you said: ${goals.map(lower).join('; ')}. Did ${goals.length === 1 ? 'it' : 'they'} happen?`,
        asks.length ? `You asked for ${asks.map(lower).join('; ')}: did any come in?` : '',
        'And how did the month go, and what will you do next?',
      ]
        .filter(Boolean)
        .join(' ');
    },
  },
  {
    // The founder answers; the assistant turns the words into the update, FounderKit supplies every number.
    q: 'SSO shipped. The account executive hire slipped: the offer goes out in January. Two intros to heads of finance came in, thank you. Good news: we signed Northwind Freight, our biggest customer yet. Bad news: one pilot churned. Next month: hire the AE and roll out Northwind. Ask: intros to VPs of operations at logistics companies. Sign it Maya.',
    run: () => [
      'investor_update',
      {
        follow_up: [
          { kind: 'goal', number: 1, status: 'not-done', note: 'The offer goes out in January' },
          { kind: 'goal', number: 2, status: 'done' },
          { kind: 'ask', number: 1, status: 'done', note: 'Two intros came in, thank you' },
        ],
        highlights: ['Signed Northwind Freight, our biggest customer yet'],
        lowlights: ['One pilot churned'],
        goals: ['Hire our first account executive', 'Roll out Northwind Freight'],
        asks: ['Intros to VPs of operations at logistics companies'],
        signoff: 'Maya',
      },
    ],
    say: (text) => {
      const items = followUps(text).filter((f) => f.status !== 'no status yet');
      const notice = linesAfter(text, 'What investors will notice:');
      const said = items.map((f) => `${lower(f.what)}: ${f.status}${f.note ? ` (${f.note})` : ''}`).join('; ');
      return `${said ? `Since last month: ${said}. ` : ''}I put that and your highlights, lowlights, goals and ask into the update in your words; every number in it comes from FounderKit.${notice.length ? ` Before you send it: ${notice[0]}` : ''}`;
    },
  },
  {
    q: 'What did we tell investors last month about our runway?',
    run: () => ['investor_update', {}],
    say: (text) => {
      const sent = linesAfter(text, 'Updates recorded as sent');
      const now = linesAfter(text, 'Key numbers').find((l) => l.startsWith('Runway:'));
      if (!sent.length) return 'You have not recorded an update as sent yet.';
      return `From your last recorded update, ${sent[sent.length - 1]}${now ? ` Today: ${now.split(' | ')[0].replace(/^Runway: /, 'runway ')}.` : ''}`;
    },
  },
  {
    q: 'I sent the update. Record it.',
    // An assistant records only an update with the founder's words in it. Tapped before the founder's answer,
    // it says so instead of recording an empty update (which the next draft would be compared with).
    before: async () => {
      const state = await client.callTool({ name: 'fk_get_state', arguments: {} });
      if (hasWords(workingDraft(state.structuredContent?.workspace?.updates, currentMonth()))) return '';
      return 'There is nothing written yet, so I did not record anything. Tell me how the month went first (here: tap the founder\'s answer, "SSO shipped. ..."); I write it into the update, and you record it once it is sent.';
    },
    run: () => ['investor_update', { record: true }],
    say: (text) => (/^Recorded /.test(text) ? text.split('\n')[0] : ''),
  },
  {
    q: "What if we hire two engineers in month 3 at $16K a month each? Don't save it.",
    run: async () => {
      const hires = (await currentHires()).map(({ month, title, monthlyCost }) => ({ month, title, monthlyCost }));
      hires.push({ month: 3, title: 'Engineer', monthlyCost: 16000 }, { month: 3, title: 'Engineer', monthlyCost: 16000 });
      return ['runway_simulator', { hires, save: false }];
    },
  },
  {
    q: 'Model a $6M Series A at $24M pre-money with a 10% option pool after the round, as a what-if.',
    run: () => ['cap_table_modeler', { round: { name: 'Series A', preMoney: 24000000, investment: 6000000, targetPoolPct: 10 }, save: false }],
  },
  {
    q: "After that round, what if we raise a $20M Series B at $80M pre with a 12% pool? How much would we each own, and what would a $60M sale pay? Don't save it.",
    run: () => [
      'cap_table_modeler',
      { laterRounds: [{ name: 'Series B', investor: 'Series B lead', preMoney: 80000000, investment: 20000000, targetPoolPct: 12 }], exitValue: 60000000, save: false },
    ],
  },
  {
    q: "We have two term sheets for our next round: Lead A offers $6M at $30M pre with a 15% pool and a 2x participating preference; Lead B offers $6M at $24M pre with a 10% pool, 1x non-participating. Which is better for us? Don't save it.",
    run: () => [
      'compare_term_sheets',
      {
        offers: [
          { name: 'Lead A', preMoney: 30000000, investment: 6000000, targetPoolPct: 15, liquidation: { multiple: 2, participating: true } },
          { name: 'Lead B', preMoney: 24000000, investment: 6000000, targetPoolPct: 10 },
        ],
        save: false,
      },
    ],
  },
  {
    // Round 37: the draft term sheet panel in the cap table view (numbers, ownership, key terms, warnings, Markdown).
    q: 'Draft a term sheet for a $6M Series A at $24M pre with a 10% pool, 1x non-participating, broad-based anti-dilution, a 3-person board with 1 investor seat and full pro rata, for my lawyer to review.',
    run: () => [
      'term_sheet_draft',
      {
        preMoney: 24000000,
        investment: 6000000,
        poolTopUp: { percentOfPost: 10 },
        investor: 'Lead investor',
        roundName: 'Series A',
        liquidation: { multiple: 1, participating: false },
        antiDilution: 'broad-based',
        boardSeats: { total: 3, investor: 1 },
        proRataPct: 100,
      },
    ],
    say: () =>
      'I opened the draft term sheet at the top of the cap table view: the round numbers, the ownership table before and after, each key term in plain English and any warnings. Copy the Markdown or download it as a .md file to send to your lawyer (it is a draft, not legal advice).',
  },
  {
    // Round 38: the cap table audit panel in the cap table view (counts, findings grouped by severity, Close).
    q: 'Audit my cap table before I send it to investors: what should I fix?',
    run: () => ['cap_table_audit', {}],
    say: (text) => {
      const last = text.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
      const head = /No problems found/i.test(text)
        ? 'No problems found'
        : /cap table is empty/i.test(text)
          ? 'Your cap table is empty, so there is nothing to audit yet'
          : `I ran the cap table audit and opened it at the top of the cap table view: ${last}`;
      return `${head}. Each finding says what to fix and the holder or field it concerns; Close hides the panel (planning model, not legal advice).`;
    },
  },
  {
    // Round 38: the investor returns panel in the cap table view (proceeds by investor at each exit price).
    q: 'If we sell for $5M, $10M or $25M, what does each investor make on their money?',
    run: () => ['investor_returns', { exitPrices: [5000000, 10000000, 25000000] }],
    say: () =>
      'I opened the investor returns panel at the top of the cap table view: what each investor put in, takes and makes on it at $5M, $10M and $25M, each one’s best and worst exit, and the totals. It is a planning model, not legal advice.',
  },
  {
    // Round 40: the founder split panel in the cap table view (cofounder_split: shares, weights, vesting schedule).
    q: 'Split founder equity between the three of us: Ana (CEO) 9/10/8, Ben (CTO) 7/8/6 and Cy (Design) 5/6/4 on role, commitment and idea; weight role 40, commitment 35, idea 25; a 12-month cliff over 48 months from 2026-01-01.',
    run: () => [
      'cofounder_split',
      {
        cofounders: [
          { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
          { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
          { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
        ],
        factorWeights: { role: 40, commitment: 35, idea: 25 },
        vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
      },
    ],
    say: () =>
      'I opened the founder split panel at the top of the cap table view: each cofounder’s share (two decimals), the factor weights, the vesting terms and the monthly vesting schedule. Copy the Markdown or download it as a .md file. It is a planning model, not legal or tax advice.',
  },
  { q: 'Grade my SaaS metrics.', run: () => ['saas_metrics_scorecard', {}] },
  { q: 'Who do I need to follow up with?', run: () => ['fundraising_pipeline', {}] },
];

// On a narrow screen the chat sits below the view, so the view a question changed is far above the button
// that was tapped and the reply is far below it. After a question runs, bring the view into sight and offer
// a button to the reply. The button sits at the top of the screen and the view is scrolled to just below it,
// so it never covers the rows it is about; it goes away once the reply is on screen, when the visitor
// scrolls or touches the page, or by itself after a few seconds.
const narrow = window.matchMedia?.('(max-width: 960px)');
const toReply = $('to-reply');
const PILL_MS = 6000;
let lastReply = null;
let pillTimer = 0;
const hidePill = () => {
  toReply.hidden = true;
  clearTimeout(pillTimer);
};
const seen = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting)) hidePill();
});
for (const ev of ['wheel', 'touchmove', 'keydown']) window.addEventListener(ev, () => !toReply.hidden && hidePill(), { passive: true });
toReply.addEventListener('click', () => {
  hidePill();
  if (!lastReply) return;
  lastReply.scrollIntoView({ block: 'center' });
  lastReply.tabIndex = -1;
  lastReply.focus({ preventScroll: true });
});
function showResult() {
  if (!narrow?.matches) return;
  lastReply = chat.lastElementChild;
  // The view's top goes just below the button (its height plus a gap), not under it.
  window.scrollTo(0, Math.max(0, window.scrollY + iframe.getBoundingClientRect().top - 56));
  if (!lastReply) return;
  seen.disconnect();
  toReply.hidden = false;
  clearTimeout(pillTimer);
  pillTimer = setTimeout(hidePill, PILL_MS);
  seen.observe(lastReply);
}

let busy = false;
async function ask(prompt) {
  if (busy) return;
  busy = true;
  try {
    const asked = bubble('user', prompt.q);
    const stop = prompt.before ? await prompt.before() : '';
    if (stop) {
      bubble('assistant', stop);
      scrollChatTo(asked);
      return;
    }
    const [name, args] = await prompt.run();
    const result = await runTool(name, args);
    const said = prompt.say && !result.isError ? prompt.say(toolText(result)) : '';
    bubble('assistant', `${said ? `${said} ` : ''}Called ${name}. The view above shows the result; this is the text the model reads:`, {
      summary: 'Tool result text',
      body: toolText(result),
    });
    scrollChatTo(asked);
  } catch (err) {
    bubble('assistant', `That did not work: ${err?.message ?? err}`);
  } finally {
    busy = false;
  }
  showResult();
}

const promptBar = $('prompts');
for (const p of PROMPTS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = p.q;
  b.addEventListener('click', () => void ask(p));
  promptBar.appendChild(b);
}

$('reset').addEventListener('click', () => {
  if (hash) {
    // Leave the shared copy for the visitor's own demo (their localStorage was never touched).
    location.replace(location.pathname + searchWithoutMode());
    return;
  }
  // Only the sample: the visitor's own company is kept.
  resetDemoFiles(SAMPLE_DIR);
  location.reload();
});

// --- "Use my own company": no assistant; the visitor drives the same tools from buttons -----

/**
 * Runs a tool for a button of the own-company panel and brings the view into sight on a phone. `reveal`: the
 * result opens a panel that the view itself scrolls into sight and focuses, so the page does not scroll here.
 */
async function openTool(name, args = {}, { reveal = false } = {}) {
  if (busy) return null;
  busy = true;
  try {
    const result = await runTool(name, args);
    if (result.isError) ownStatus(toolText(result));
    return result;
  } catch (err) {
    ownStatus(`That did not work: ${err?.message ?? err}`);
    return null;
  } finally {
    busy = false;
    if (narrow?.matches && !reveal) window.scrollTo(0, Math.max(0, window.scrollY + iframe.getBoundingClientRect().top - 8));
  }
}
/**
 * "Import from QuickBooks, Xero or a CSV" (import_financials) and "Import from Stripe / Paddle / Lemon Squeezy / Polar / Recurly / RevenueCat"
 * (import_subscriptions with that source, `data-import='stripe'|'paddle'|'lemonsqueezy'|'polar'|'recurly'|'revenuecat'`): the tool with no file
 * opens the Runway view at its import panel. The frame gets the focus first: the view puts it on
 * the file input only when the frame has it.
 */
function openImport(which) {
  iframe.focus();
  const billing = ['stripe', 'paddle', 'lemonsqueezy', 'polar', 'recurly', 'revenuecat'].includes(which);
  return openTool(billing ? 'import_subscriptions' : 'import_financials', billing ? { source: which } : {}, { reveal: true });
}
for (const b of document.querySelectorAll('#own [data-open]')) {
  b.addEventListener('click', () => void (b.hasAttribute('data-import') ? openImport(b.dataset.import) : openTool(b.dataset.open)));
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'company';
/** Imported files larger than this are refused before they are read (a workspace is tens of KB). */
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

if (own) {
  const ws = await store.load();
  $('own-name').value = ws.company.name;
  $('own-currency').value = ws.company.currency;
  $('own-save').addEventListener('click', async () => {
    const name = $('own-name').value.trim();
    const currency = $('own-currency').value.trim().toUpperCase();
    const result = await openTool('set_company_profile', { ...(name ? { name } : {}), ...(currency ? { currency } : {}) });
    if (result && !result.isError) ownStatus(`Saved: ${name || ws.company.name}${currency ? `, ${currency}` : ''}.`);
  });

  // The workspace file as FounderKit keeps it, so it opens in an install too (~/.founderkit/workspace.json).
  $('own-export').addEventListener('click', async () => {
    const current = await store.load();
    const blob = new Blob([`${JSON.stringify(current, null, 2)}\n`], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `founderkit-${slug(current.company.name)}-${isoDate(new Date())}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    ownStatus(`Exported ${current.company.name} as ${a.download}. Keep it somewhere safe; Import brings it back here or in another browser.`);
  });

  // The cap table as an Open Cap Table Format package: export_ocf on the server in this page, which also opens the
  // cap table view; the .ocf.zip it attaches is saved from here. Nothing leaves the browser.
  $('own-ocf').addEventListener('click', async () => {
    const result = await openTool('export_ocf', {});
    const file = result && !result.isError ? (result.content ?? []).find((c) => c.type === 'resource' && c.resource?.blob) : null;
    if (!file) return;
    const bin = atob(file.resource.blob);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    a.download = file.resource.uri.replace(/^file:\/\/\//, '');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    const info = result.structuredContent?.ocfExport;
    const left = info ? `${info.notCarried.length} thing${info.notCarried.length === 1 ? '' : 's'} OCF does not carry and ${info.assumed.length} filled in` : 'notes';
    ownStatus(`Downloaded ${a.download}: the cap table in Open Cap Table Format. Its manifest lists ${left}; "Download OCF package" under the cap table shows them.`);
  });

  // The holders CSV: export_cap_table_csv on the server in this page, which also opens the cap table view; the CSV
  // it attaches is saved from here. Nothing leaves the browser.
  $('own-csv').addEventListener('click', async () => {
    const result = await openTool('export_cap_table_csv', {});
    const file = result && !result.isError ? (result.content ?? []).find((c) => c.type === 'resource' && typeof c.resource?.text === 'string') : null;
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([file.resource.text], { type: 'text/csv' }));
    a.download = file.resource.uri.replace(/^file:\/\/\//, '');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    const counts = result.structuredContent?.csvExport?.counts;
    ownStatus(`Downloaded ${a.download}: ${counts ? `${counts.holders} shareholder${counts.holders === 1 ? '' : 's'} and ${counts.optionGrants} option grant${counts.optionGrants === 1 ? '' : 's'}` : 'the cap table'} as CSV. "Import from CSV" in the cap table imports it back.`);
  });

  $('own-import').addEventListener('change', async (ev) => {
    const input = ev.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) return ownStatus(`${file.name} is too large for a FounderKit workspace (over 5 MB); nothing was imported.`);
    let raw;
    try {
      // A leading UTF-8 BOM (Windows Notepad) is not part of the JSON (the server's import_workspace strips it too).
      raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    } catch {
      return ownStatus(`${file.name} is not a JSON file; nothing was imported.`);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !['company', 'runway', 'capTable', 'metrics'].some((k) => k in raw)) {
      return ownStatus(`${file.name} is not a FounderKit workspace (it has no company, runway, cap table or metrics); nothing was imported.`);
    }
    // The store's own repair: a hand-edited or older file is made whole, exactly as an install reads it.
    const next = repairWorkspace(raw);
    await store.update((w) => {
      for (const k of Object.keys(w)) delete w[k];
      Object.assign(w, next);
    });
    const n = (list, one, many) => {
      const k = list?.length ?? 0;
      return `${k} ${k === 1 ? one : many}`;
    };
    switchTo(
      'own',
      `Imported ${next.company.name} from ${file.name}: ${n(next.capTable.holders, 'shareholder', 'shareholders')}, ${n(next.pipeline.investors, 'investor', 'investors')}, ${n(next.updates?.sent, 'update', 'updates')} recorded as sent. It replaced what was here.`,
    );
  });

  let confirmDelete = false;
  const del = $('own-delete');
  del.addEventListener('click', () => {
    if (!confirmDelete) {
      confirmDelete = true;
      del.classList.add('confirm');
      del.textContent = 'Click again to delete it (export first to keep a copy)';
      return;
    }
    resetDemoFiles(OWN_DIR);
    switchTo('own', 'Deleted your company from this browser. This is a blank workspace.');
  });
  del.addEventListener('blur', () => {
    confirmDelete = false;
    del.classList.remove('confirm');
    del.textContent = 'Delete my company from this browser';
  });
}

await initialized;
await runTool('founder_dashboard', {});
document.body.dataset.ready = '1';
// A click on a button that drives the view before this point was held by the page (index.html) and is done now,
// after the dashboard, so the dashboard does not replace what it opened.
const held = window.fkHeld;
window.fkHeld = null;
$('held').textContent = '';
if (held) {
  held.removeAttribute('aria-busy');
  held.click();
}
