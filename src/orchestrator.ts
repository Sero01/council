import type { AgentEvent, AgentName, AgentState, CouncilAgent, Speaker } from './agents/types.js';

export interface UiSink {
  onMessage(speaker: Speaker, text: string): void;
  onTool(agent: AgentName, description: string): void;
  onStatus(agent: AgentName, state: AgentState): void;
  onError(agent: AgentName, message: string): void;
  onNotice(text: string): void;
}

export interface TranscriptSink {
  append(speaker: Speaker, text: string): void;
  saveSession(agent: AgentName, id: string): void;
}

const PASS_RE = /^pass\b/i;

export function isPass(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length === 0 || (PASS_RE.test(trimmed) && trimmed.length <= 60);
}

export function parseMentions(text: string): AgentName[] {
  const mentions = new Set<AgentName>();
  for (const match of text.matchAll(/@(claude|codex)\b/gi)) {
    mentions.add(match[1].toLowerCase() as AgentName);
  }
  return [...mentions];
}

export class Orchestrator {
  private readonly agents: CouncilAgent[];
  private readonly ui: UiSink;
  private readonly transcript: TranscriptSink | null;
  private readonly maxHops: number;
  private hops = 0;
  private capNoticeShown = false;
  readonly muted = new Set<AgentName>();

  constructor(
    agents: CouncilAgent[],
    ui: UiSink,
    transcript: TranscriptSink | null = null,
    maxHops = 4,
  ) {
    this.agents = agents;
    this.ui = ui;
    this.transcript = transcript;
    this.maxHops = maxHops;
  }

  postUserMessage(text: string): void {
    this.hops = 0;
    this.capNoticeShown = false;
    this.ui.onMessage('user', text);
    this.transcript?.append('user', text);
    const mentions = parseMentions(text);
    const targets = mentions.length > 0 ? mentions : this.agents.map((a) => a.name);
    for (const agent of this.agents) {
      const expectReply = targets.includes(agent.name) && !this.muted.has(agent.name);
      agent.deliver(`[user]: ${text}`, expectReply);
    }
  }

  handleAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'status':
        this.ui.onStatus(event.agent, event.state);
        break;
      case 'tool':
        this.ui.onTool(event.agent, event.description);
        break;
      case 'error':
        this.ui.onError(event.agent, event.message);
        break;
      case 'session':
        this.transcript?.saveSession(event.agent, event.id);
        break;
      case 'reply':
        this.handleReply(event.agent, event.text);
        break;
    }
  }

  private handleReply(from: AgentName, text: string): void {
    if (isPass(text)) return;
    this.ui.onMessage(from, text);
    this.transcript?.append(from, text);
    for (const other of this.agents) {
      if (other.name === from) continue;
      const expectReply = this.hops < this.maxHops && !this.muted.has(other.name);
      other.deliver(`[${from}]: ${text}`, expectReply);
      if (expectReply) {
        this.hops++;
      } else if (!this.muted.has(other.name) && !this.capNoticeShown) {
        this.capNoticeShown = true;
        this.ui.onNotice('agent-to-agent exchange cap reached — the floor is yours');
      }
    }
  }

  setModel(name: AgentName, model: string): boolean {
    const agent = this.agents.find((a) => a.name === name);
    if (!agent) return false;
    agent.setModel(model);
    return true;
  }

  async stop(): Promise<void> {
    await Promise.all(this.agents.map((a) => a.stop()));
  }
}
