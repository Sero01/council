import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentName, Speaker } from './agents/types.js';
import type { TranscriptSink } from './orchestrator.js';

export class Transcript implements TranscriptSink {
  private readonly dir: string;
  private readonly logPath: string;
  private readonly statePath: string;

  constructor(workspace: string) {
    this.dir = join(workspace, '.council');
    this.logPath = join(this.dir, 'transcript.jsonl');
    this.statePath = join(this.dir, 'state.json');
    mkdirSync(this.dir, { recursive: true });
  }

  append(speaker: Speaker, text: string): void {
    const entry = { speaker, text, ts: new Date().toISOString() };
    appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`);
  }

  saveSession(agent: AgentName, id: string): void {
    let state: Record<string, string> = {};
    try {
      state = JSON.parse(readFileSync(this.statePath, 'utf8'));
    } catch {
      // first write
    }
    state[agent] = id;
    writeFileSync(this.statePath, `${JSON.stringify(state, null, 2)}\n`);
  }
}
