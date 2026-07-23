import { resolve } from 'node:path';
import { render } from 'ink';
import { App } from './tui/App.js';

if (!process.stdin.isTTY) {
  console.error('council needs an interactive terminal — run it directly in your shell.');
  process.exit(1);
}

const workspace = resolve(process.argv[2] ?? process.cwd());
render(<App workspace={workspace} />);
