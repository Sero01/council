import { Box, Text } from 'ink';
import type { AgentName, Speaker } from '../agents/types.js';

export type LogItem =
  | { kind: 'message'; speaker: Speaker; text: string }
  | { kind: 'tool'; agent: AgentName; description: string }
  | { kind: 'notice'; text: string }
  | { kind: 'error'; agent: AgentName; text: string };

export const SPEAKER_COLORS: Record<Speaker, string> = {
  user: 'cyan',
  claude: 'magenta',
  codex: 'green',
};

export const SPEAKER_LABELS: Record<Speaker, string> = {
  user: 'you',
  claude: 'claude',
  codex: 'codex',
};

export function LogLine({ item }: { item: LogItem }) {
  switch (item.kind) {
    case 'message':
      return (
        <Box flexDirection="column" marginBottom={1}>
          <Text color={SPEAKER_COLORS[item.speaker]} bold>
            {SPEAKER_LABELS[item.speaker]}
          </Text>
          <Text>{item.text}</Text>
        </Box>
      );
    case 'tool':
      return (
        <Text dimColor>
          {'  ⚙ '}
          <Text color={SPEAKER_COLORS[item.agent]}>{item.agent}</Text> {item.description}
        </Text>
      );
    case 'notice':
      return <Text dimColor italic>— {item.text} —</Text>;
    case 'error':
      return (
        <Text color="red">✗ {item.agent}: {item.text}</Text>
      );
  }
}
