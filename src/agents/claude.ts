import { query, type Query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { councilRules } from '../prompts.js';
import type { AgentEventHandler, CouncilAgent } from './types.js';

function describeToolUse(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'Bash':
      return `$ ${input.command}`;
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return `editing ${input.file_path ?? input.notebook_path}`;
    case 'Read':
      return `reading ${input.file_path}`;
    case 'Glob':
    case 'Grep':
      return `searching ${input.pattern}`;
    case 'TodoWrite':
      return 'updating todo list';
    default:
      return name;
  }
}

export class ClaudeAgent implements CouncilAgent {
  readonly name = 'claude' as const;
  private readonly onEvent: AgentEventHandler;
  private readonly queue: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private stopped = false;
  private readonly session: Query;

  constructor(opts: { cwd: string; onEvent: AgentEventHandler; model?: string }) {
    this.onEvent = opts.onEvent;
    this.session = query({
      prompt: this.inputStream(),
      options: {
        cwd: opts.cwd,
        model: opts.model,
        permissionMode: 'bypassPermissions',
        allowDangerouslySkipPermissions: true,
        systemPrompt: { type: 'preset', preset: 'claude_code', append: councilRules('claude') },
      },
    });
    void this.readLoop();
  }

  setModel(model: string): void {
    this.session.setModel(model).catch((err: unknown) => {
      this.onEvent({ type: 'error', agent: 'claude', message: `model switch failed: ${err}` });
    });
  }

  deliver(text: string, expectReply: boolean): void {
    this.queue.push({
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      shouldQuery: expectReply,
    });
    if (expectReply) this.onEvent({ type: 'status', agent: 'claude', state: 'thinking' });
    this.wake?.();
  }

  private async *inputStream(): AsyncIterable<SDKUserMessage> {
    while (!this.stopped) {
      while (this.queue.length > 0) yield this.queue.shift()!;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }

  private async readLoop(): Promise<void> {
    try {
      for await (const msg of this.session) {
        if (msg.type === 'system' && msg.subtype === 'init') {
          this.onEvent({ type: 'session', agent: 'claude', id: msg.session_id });
        } else if (msg.type === 'assistant') {
          for (const block of msg.message.content) {
            if (block.type === 'tool_use') {
              this.onEvent({ type: 'status', agent: 'claude', state: 'working' });
              this.onEvent({
                type: 'tool',
                agent: 'claude',
                description: describeToolUse(block.name, block.input as Record<string, unknown>),
              });
            }
          }
        } else if (msg.type === 'result') {
          if (msg.subtype === 'success') {
            this.onEvent({ type: 'reply', agent: 'claude', text: msg.result });
          } else {
            this.onEvent({ type: 'error', agent: 'claude', message: `turn failed: ${msg.subtype}` });
          }
          this.onEvent({ type: 'status', agent: 'claude', state: 'idle' });
        }
      }
    } catch (err) {
      if (!this.stopped) {
        this.onEvent({ type: 'error', agent: 'claude', message: String(err) });
        this.onEvent({ type: 'status', agent: 'claude', state: 'idle' });
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    this.session.close();
  }
}
