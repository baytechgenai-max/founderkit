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
import { currentMonth, repairWorkspace, Store } from '../../backend/src/store';
import { keepInMemoryOnly, resetDemoFiles } from './shims/fs.js';

/** Shown to the model as "Workspace file: ..."; it is the localStorage key prefix too. */
const STORE_DIR = 'browser-localStorage';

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
if (!shared) {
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
// With a client, the bridge forwards the view's own tool calls (saves, reloads) to the server.
const bridge = new AppBridge(
  client,
  { name: 'founderkit-web-demo', version: '0.1.0' },
  { openLinks: {}, serverTools: {}, logging: {}, updateModelContext: { text: {} }, message: { text: {} } },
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
    location.replace(location.pathname + location.search);
    return;
  }
  resetDemoFiles();
  location.reload();
});

await initialized;
await runTool('founder_dashboard', {});
document.body.dataset.ready = '1';
