import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { render } from 'ink';
import { App } from './tui/App.js';

if (!process.stdin.isTTY) {
  console.error('council needs an interactive terminal — run it directly in your shell.');
  process.exit(1);
}

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const;
type Effort = (typeof EFFORTS)[number];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'claude-model': { type: 'string' },
    'codex-model': { type: 'string' },
    'codex-effort': { type: 'string' },
    'max-hops': { type: 'string' },
  },
});

const maxHops = values['max-hops'] === undefined ? undefined : Number(values['max-hops']);
if (maxHops !== undefined && (!Number.isInteger(maxHops) || maxHops < 0)) {
  console.error('--max-hops must be a non-negative integer');
  process.exit(1);
}

const effort = values['codex-effort'];
if (effort !== undefined && !EFFORTS.includes(effort as Effort)) {
  console.error(`--codex-effort must be one of: ${EFFORTS.join(', ')}`);
  process.exit(1);
}

const workspace = resolve(positionals[0] ?? process.cwd());
render(
  <App
    workspace={workspace}
    claudeModel={values['claude-model']}
    codexModel={values['codex-model']}
    codexEffort={effort as Effort | undefined}
    maxHops={maxHops}
  />,
);
