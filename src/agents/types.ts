export type AgentName = 'claude' | 'codex';
export type Speaker = AgentName | 'user';

export type AgentState = 'idle' | 'thinking' | 'working';

export type AgentEvent =
  | { type: 'status'; agent: AgentName; state: AgentState }
  | { type: 'tool'; agent: AgentName; description: string }
  | { type: 'reply'; agent: AgentName; text: string }
  | { type: 'session'; agent: AgentName; id: string }
  | { type: 'error'; agent: AgentName; message: string };

export type AgentEventHandler = (event: AgentEvent) => void;

export interface CouncilAgent {
  readonly name: AgentName;
  /**
   * Deliver a chat message to this agent. When expectReply is false the
   * message is context-only: the agent sees it before its next real turn
   * but is not prompted to respond.
   */
  deliver(text: string, expectReply: boolean): void;
  /** Switch the underlying model. Takes effect from the agent's next turn. */
  setModel(model: string): void;
  stop(): Promise<void>;
}
