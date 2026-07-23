import { describe, expect, it } from 'vitest';
import type { AgentName, CouncilAgent, Speaker } from './agents/types.js';
import { isPass, Orchestrator, parseMentions, type UiSink } from './orchestrator.js';

class FakeAgent implements CouncilAgent {
  readonly deliveries: Array<{ text: string; expectReply: boolean }> = [];
  model: string | undefined;
  constructor(readonly name: AgentName) {}
  deliver(text: string, expectReply: boolean): void {
    this.deliveries.push({ text, expectReply });
  }
  setModel(model: string): void {
    this.model = model;
  }
  async stop(): Promise<void> {}
}

function setup(maxHops = 4) {
  const claude = new FakeAgent('claude');
  const codex = new FakeAgent('codex');
  const messages: Array<{ speaker: Speaker; text: string }> = [];
  const notices: string[] = [];
  const ui: UiSink = {
    onMessage: (speaker, text) => messages.push({ speaker, text }),
    onTool: () => {},
    onStatus: () => {},
    onError: () => {},
    onNotice: (text) => notices.push(text),
  };
  const orch = new Orchestrator([claude, codex], ui, null, maxHops);
  return { orch, claude, codex, messages, notices };
}

describe('isPass', () => {
  it('detects bare and decorated PASS', () => {
    expect(isPass('PASS')).toBe(true);
    expect(isPass('  pass.  ')).toBe(true);
    expect(isPass('PASS — nothing to add')).toBe(true);
    expect(isPass('')).toBe(true);
  });

  it('does not swallow real content', () => {
    expect(isPass('Passwords should be hashed')).toBe(false);
    expect(isPass('I fixed the bug')).toBe(false);
  });
});

describe('parseMentions', () => {
  it('finds mentioned agents once each', () => {
    expect(parseMentions('hey @codex and @CODEX check with @claude')).toEqual(['codex', 'claude']);
    expect(parseMentions('no mentions here')).toEqual([]);
    expect(parseMentions('email@claudette.com')).toEqual([]);
  });
});

describe('Orchestrator', () => {
  it('broadcasts user messages to both agents expecting replies', () => {
    const { orch, claude, codex, messages } = setup();
    orch.postUserMessage('hello all');
    expect(claude.deliveries).toEqual([{ text: '[user]: hello all', expectReply: true }]);
    expect(codex.deliveries).toEqual([{ text: '[user]: hello all', expectReply: true }]);
    expect(messages).toEqual([{ speaker: 'user', text: 'hello all' }]);
  });

  it('mention targets one agent, other gets context-only delivery', () => {
    const { orch, claude, codex } = setup();
    orch.postUserMessage('@codex what does this do?');
    expect(codex.deliveries[0].expectReply).toBe(true);
    expect(claude.deliveries[0].expectReply).toBe(false);
  });

  it('suppresses PASS replies entirely', () => {
    const { orch, claude, codex, messages } = setup();
    orch.postUserMessage('hi');
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'PASS' });
    expect(messages.filter((m) => m.speaker === 'claude')).toHaveLength(0);
    expect(codex.deliveries).toHaveLength(1);
    void claude;
  });

  it('rebroadcasts agent replies to the other agent with attribution', () => {
    const { orch, codex } = setup();
    orch.postUserMessage('hi');
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'taking src/foo.ts' });
    expect(codex.deliveries[1]).toEqual({ text: '[claude]: taking src/foo.ts', expectReply: true });
  });

  it('caps agent-to-agent hops, then delivers context-only and notifies once', () => {
    const { orch, claude, codex, notices } = setup(2);
    orch.postUserMessage('debate this');
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'point' }); // hop 1
    orch.handleAgentEvent({ type: 'reply', agent: 'codex', text: 'counter' }); // hop 2
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'rebuttal' }); // capped
    expect(codex.deliveries.map((d) => d.expectReply)).toEqual([true, true, false]);
    expect(claude.deliveries.map((d) => d.expectReply)).toEqual([true, true]);
    expect(notices).toHaveLength(1);

    orch.postUserMessage('next topic'); // cap resets
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'fresh point' });
    expect(codex.deliveries.at(-1)).toEqual({ text: '[claude]: fresh point', expectReply: true });
  });

  it('raising maxHops mid-round allows further agent exchanges', () => {
    const { orch, codex } = setup(1);
    orch.postUserMessage('go');
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'one' }); // hop 1
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'two' }); // capped
    expect(codex.deliveries.map((d) => d.expectReply)).toEqual([true, true, false]);

    orch.maxHops = 5;
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'three' });
    expect(codex.deliveries.at(-1)?.expectReply).toBe(true);
  });

  it('routes model switches to the named agent', () => {
    const { orch, claude, codex } = setup();
    expect(orch.setModel('claude', 'opus')).toBe(true);
    expect(claude.model).toBe('opus');
    expect(codex.model).toBeUndefined();
  });

  it('muted agents never get expectReply deliveries', () => {
    const { orch, claude, codex } = setup();
    orch.muted.add('codex');
    orch.postUserMessage('hello');
    expect(codex.deliveries[0].expectReply).toBe(false);
    orch.handleAgentEvent({ type: 'reply', agent: 'claude', text: 'a thought' });
    expect(codex.deliveries[1].expectReply).toBe(false);
    void claude;
  });
});
