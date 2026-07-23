// Live smoke test: runs one council round against the real claude + codex CLIs.
// Usage: npx tsx scripts/smoke.ts <workspace-dir> "<message>"
import { resolve } from 'node:path';
import { ClaudeAgent } from '../src/agents/claude.js';
import { CodexAgent } from '../src/agents/codex.js';
import type { AgentName } from '../src/agents/types.js';
import { Orchestrator, type UiSink } from '../src/orchestrator.js';

const workspace = resolve(process.argv[2] ?? process.cwd());
const message = process.argv[3] ?? 'Introduce yourselves in one sentence each.';

const replied = new Set<AgentName>();
let done: () => void;
const allReplied = new Promise<void>((r) => (done = r));

const ui: UiSink = {
  onMessage: (speaker, text) => {
    console.log(`\n[${speaker}] ${text}`);
    if (speaker !== 'user') {
      replied.add(speaker);
      if (replied.size === 2) done();
    }
  },
  onTool: (agent, description) => console.log(`  (${agent} tool) ${description}`),
  onStatus: (agent, state) => console.log(`  (${agent} → ${state})`),
  onError: (agent, msg) => {
    console.error(`  (${agent} ERROR) ${msg}`);
    replied.add(agent);
    if (replied.size === 2) done();
  },
  onNotice: (text) => console.log(`  — ${text}`),
};

let orch: Orchestrator;
const onEvent = (e: Parameters<Orchestrator['handleAgentEvent']>[0]) => orch.handleAgentEvent(e);
const agents = [
  new ClaudeAgent({ cwd: workspace, onEvent, model: process.env.COUNCIL_CLAUDE_MODEL }),
  new CodexAgent({ cwd: workspace, onEvent, model: process.env.COUNCIL_CODEX_MODEL }),
];
orch = new Orchestrator(agents, ui, null, 0); // maxHops 0: no cross-talk in smoke test

console.log(`workspace: ${workspace}\nposting: ${message}`);
orch.postUserMessage(message);

const timeout = setTimeout(() => {
  console.error('TIMEOUT waiting for replies');
  process.exit(1);
}, 180_000);

await allReplied;
clearTimeout(timeout);
await orch.stop();
console.log('\nsmoke test OK');
process.exit(0);
