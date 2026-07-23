import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { useMemo, useRef, useState } from 'react';
import { Box, Static, Text, useApp } from 'ink';
import TextInput from 'ink-text-input';
import { ClaudeAgent } from '../agents/claude.js';
import { CodexAgent } from '../agents/codex.js';
import type { AgentName, AgentState } from '../agents/types.js';
import { Orchestrator, type UiSink } from '../orchestrator.js';
import { Transcript } from '../transcript.js';
import { LogLine, SPEAKER_COLORS, type LogItem } from './Message.js';

type LoggedItem = LogItem & { id: number };

const STATE_COLORS: Record<AgentState, string> = {
  idle: 'gray',
  thinking: 'yellow',
  working: 'greenBright',
};

export interface AppProps {
  workspace: string;
  claudeModel?: string;
  codexModel?: string;
  codexEffort?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  maxHops?: number;
}

export function App({ workspace, claudeModel, codexModel, codexEffort, maxHops }: AppProps) {
  const { exit } = useApp();
  const [log, setLog] = useState<LoggedItem[]>([]);
  const [logKey, setLogKey] = useState(0);
  const [statuses, setStatuses] = useState<Record<AgentName, AgentState>>({
    claude: 'idle',
    codex: 'idle',
  });
  const [input, setInput] = useState('');
  const [mutedNames, setMutedNames] = useState<AgentName[]>([]);
  const [models, setModels] = useState<Record<AgentName, string | undefined>>({
    claude: claudeModel,
    codex: codexModel,
  });
  const nextId = useRef(0);

  const push = (item: LogItem) => {
    setLog((prev) => [...prev, { ...item, id: nextId.current++ }]);
  };

  const orchestrator = useMemo(() => {
    const ui: UiSink = {
      onMessage: (speaker, text) => push({ kind: 'message', speaker, text }),
      onTool: (agent, description) => push({ kind: 'tool', agent, description }),
      onStatus: (agent, state) => setStatuses((prev) => ({ ...prev, [agent]: state })),
      onError: (agent, message) => push({ kind: 'error', agent, text: message }),
      onNotice: (text) => push({ kind: 'notice', text }),
    };
    let orch: Orchestrator;
    const onEvent = (event: Parameters<Orchestrator['handleAgentEvent']>[0]) =>
      orch.handleAgentEvent(event);
    const agents = [
      new ClaudeAgent({ cwd: workspace, onEvent, model: claudeModel }),
      new CodexAgent({ cwd: workspace, onEvent, model: codexModel, effort: codexEffort }),
    ];
    orch = new Orchestrator(agents, ui, new Transcript(workspace), maxHops);
    push({
      kind: 'notice',
      text: `council in ${workspace} — chatting with claude & codex. @mention to target one, /help for commands`,
    });
    if (!existsSync(join(workspace, '.git'))) {
      push({
        kind: 'notice',
        text: 'warning: not a git repository — both agents run fully unattended here',
      });
    }
    return orch;
  }, [workspace]);

  const handleCommand = (line: string) => {
    const [cmd, ...args] = line.slice(1).split(/\s+/);
    const agentArg = args[0]?.toLowerCase() as AgentName | undefined;
    switch (cmd) {
      case 'quit':
      case 'exit':
        void orchestrator.stop().finally(() => exit());
        break;
      case 'clear':
        process.stdout.write('\x1B[2J\x1B[H');
        setLog([]);
        setLogKey((k) => k + 1);
        break;
      case 'mute':
        if (agentArg === 'claude' || agentArg === 'codex') {
          orchestrator.muted.add(agentArg);
          setMutedNames([...orchestrator.muted]);
          push({ kind: 'notice', text: `${agentArg} muted` });
        } else {
          push({ kind: 'notice', text: 'usage: /mute claude|codex' });
        }
        break;
      case 'unmute':
        if (agentArg === 'claude' || agentArg === 'codex') {
          orchestrator.muted.delete(agentArg);
          setMutedNames([...orchestrator.muted]);
          push({ kind: 'notice', text: `${agentArg} unmuted` });
        } else {
          push({ kind: 'notice', text: 'usage: /unmute claude|codex' });
        }
        break;
      case 'model': {
        const model = args[1];
        if ((agentArg === 'claude' || agentArg === 'codex') && model) {
          orchestrator.setModel(agentArg, model);
          setModels((prev) => ({ ...prev, [agentArg]: model }));
          push({ kind: 'notice', text: `${agentArg} model → ${model} (from its next turn)` });
        } else if (args.length === 0) {
          push({
            kind: 'notice',
            text: `models — claude: ${models.claude ?? 'default'}, codex: ${models.codex ?? 'default'}`,
          });
        } else {
          push({ kind: 'notice', text: 'usage: /model [claude|codex <model>]' });
        }
        break;
      }
      case 'hop':
      case 'hops': {
        if (args.length === 0) {
          push({ kind: 'notice', text: `agent-to-agent hop cap: ${orchestrator.maxHops}` });
          break;
        }
        const n = Number(args[0]);
        if (Number.isInteger(n) && n >= 0) {
          orchestrator.maxHops = n;
          push({
            kind: 'notice',
            text: `hop cap → ${n}${n === 0 ? ' (agents will not respond to each other)' : ''}`,
          });
        } else {
          push({ kind: 'notice', text: 'usage: /hop [n] — n ≥ 0' });
        }
        break;
      }
      case 'help':
        push({
          kind: 'notice',
          text: 'commands: /quit /clear /mute claude|codex /unmute claude|codex /model [claude|codex <name>] /hop [n] — @claude or @codex targets one agent',
        });
        break;
      default:
        push({ kind: 'notice', text: `unknown command: /${cmd}` });
    }
  };

  const handleSubmit = (value: string) => {
    const line = value.trim();
    setInput('');
    if (line.length === 0) return;
    if (line.startsWith('/')) {
      handleCommand(line);
    } else {
      orchestrator.postUserMessage(line);
    }
  };

  return (
    <Box flexDirection="column">
      <Static key={logKey} items={log}>
        {(item) => <LogLine key={item.id} item={item} />}
      </Static>
      <Box marginTop={1}>
        {(['claude', 'codex'] as const).map((name) => (
          <Box key={name} marginRight={2}>
            <Text color={SPEAKER_COLORS[name]} bold>
              {name}
            </Text>
            <Text color={STATE_COLORS[statuses[name]]}>
              {' '}
              {mutedNames.includes(name) ? 'muted' : statuses[name]}
            </Text>
            {models[name] && <Text dimColor> ({models[name]})</Text>}
          </Box>
        ))}
      </Box>
      <Box>
        <Text color="cyan" bold>
          {'> '}
        </Text>
        <TextInput value={input} onChange={setInput} onSubmit={handleSubmit} />
      </Box>
    </Box>
  );
}
