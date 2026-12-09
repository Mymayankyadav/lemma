import type { MoneySearchAccess } from '../types';

export interface CommandContext {
  money?: MoneySearchAccess;
}

export interface CommandExecutionContext {
  getLocation: () => string;
  navigate: (to: string, options?: { replace?: boolean; state?: Record<string, unknown> }) => void;
  invalidate?: (keys: readonly string[]) => void;
}

export interface CommandOutcome {
  message: string;
  undo: () => Promise<void>;
}

export interface CommandPreview {
  id: string;
  title: string;
  detail: string;
  execute?: (context: CommandExecutionContext & { assertCurrent: () => void }) => Promise<CommandOutcome>;
}

export interface SearchCommand {
  name: string;
  usage: string;
  enabled?: () => boolean;
  preview: (args: string, context: CommandContext) => Omit<CommandPreview, 'id'> | null;
}
