import { Codex, type Thread, type ThreadOptions } from '@openai/codex-sdk';
import { councilRules } from '../prompts.js';
import type { AgentEventHandler, CouncilAgent } from './types.js';

export class CodexAgent implements CouncilAgent {
  readonly name = 'codex' as const;
  private readonly onEvent: AgentEventHandler;
  private readonly codex = new Codex();
  private thread: Thread;
  private threadOptions: ThreadOptions;
  private readonly contextBuffer: string[] = [];
  private readonly queue: string[] = [];
  private pumping = false;
  private rulesSent = false;
  private stopped = false;

  constructor(opts: {
    cwd: string;
    onEvent: AgentEventHandler;
    model?: string;
    effort?: ThreadOptions['modelReasoningEffort'];
  }) {
    this.onEvent = opts.onEvent;
    this.threadOptions = {
      workingDirectory: opts.cwd,
      sandboxMode: 'danger-full-access',
      skipGitRepoCheck: true,
      model: opts.model,
      modelReasoningEffort: opts.effort,
    };
    this.thread = this.codex.startThread(this.threadOptions);
  }

  setModel(model: string): void {
    this.threadOptions = { ...this.threadOptions, model };
    // Resuming the existing thread id keeps the conversation history; a fresh
    // thread is only started when no turn has run yet.
    this.thread = this.thread.id
      ? this.codex.resumeThread(this.thread.id, this.threadOptions)
      : this.codex.startThread(this.threadOptions);
  }

  deliver(text: string, expectReply: boolean): void {
    if (!expectReply) {
      this.contextBuffer.push(text);
      return;
    }
    this.queue.push(text);
    this.onEvent({ type: 'status', agent: 'codex', state: 'thinking' });
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    while (this.queue.length > 0 && !this.stopped) {
      const parts: string[] = [];
      if (!this.rulesSent) {
        parts.push(councilRules('codex'));
        this.rulesSent = true;
      }
      parts.push(...this.contextBuffer.splice(0), this.queue.shift()!);
      await this.runTurn(parts.join('\n\n'));
    }
    this.pumping = false;
    this.onEvent({ type: 'status', agent: 'codex', state: 'idle' });
  }

  private async runTurn(prompt: string): Promise<void> {
    try {
      const { events } = await this.thread.runStreamed(prompt);
      const replyParts: string[] = [];
      for await (const event of events) {
        if (this.stopped) break;
        switch (event.type) {
          case 'thread.started':
            this.onEvent({ type: 'session', agent: 'codex', id: event.thread_id });
            break;
          case 'item.started':
            if (event.item.type === 'command_execution' || event.item.type === 'file_change') {
              this.onEvent({ type: 'status', agent: 'codex', state: 'working' });
            }
            break;
          case 'item.completed': {
            const item = event.item;
            if (item.type === 'agent_message') {
              replyParts.push(item.text);
            } else if (item.type === 'command_execution') {
              this.onEvent({ type: 'tool', agent: 'codex', description: `$ ${item.command}` });
            } else if (item.type === 'file_change') {
              const files = item.changes.map((c) => c.path).join(', ');
              this.onEvent({ type: 'tool', agent: 'codex', description: `editing ${files}` });
            } else if (item.type === 'error') {
              this.onEvent({ type: 'error', agent: 'codex', message: item.message });
            }
            break;
          }
          case 'turn.failed':
            this.onEvent({ type: 'error', agent: 'codex', message: event.error.message });
            break;
          case 'error':
            this.onEvent({ type: 'error', agent: 'codex', message: event.message });
            break;
        }
      }
      this.onEvent({ type: 'reply', agent: 'codex', text: replyParts.join('\n\n') });
    } catch (err) {
      this.onEvent({ type: 'error', agent: 'codex', message: String(err) });
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }
}
