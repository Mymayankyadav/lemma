import { recentSession } from '../../../ui/v7/recentScope';
import { logCommand } from './money';
import { researchCommand } from './research';
import { readCommand, reviewCommand, timerCommand } from './study';
import { noteCommand, settingsCommand, taskCommand } from './workspace';
import type { CommandContext, CommandExecutionContext, CommandOutcome, CommandPreview, SearchCommand } from './types';

const commands = new Map<string, SearchCommand>();

/** Feature modules can add a command with a local preview and its own reversible action. */
export function registerSearchCommand(command: SearchCommand): () => void {
  if (!/^[a-z][a-z0-9-]*$/.test(command.name) || commands.has(command.name)) throw Error('Invalid or duplicate search command.');
  commands.set(command.name, command);
  return () => { if (commands.get(command.name) === command) commands.delete(command.name); };
}

for (const command of [taskCommand, noteCommand, timerCommand, logCommand, reviewCommand, readCommand, settingsCommand, researchCommand]) {
  registerSearchCommand(command);
}

export function previewSearchCommands(query: string, context: CommandContext = {}): CommandPreview[] {
  const match = /^\/([a-z0-9-]*)(?:\s+(.*))?$/is.exec(query.trim());
  if (!match) return [];
  const name = match[1].toLowerCase();
  const args = match[2]?.trim() ?? '';
  const command = commands.get(name);
  if (command) {
    if (command.enabled?.() === false) return [];
    const preview = command.preview(args, context);
    return [{ id: name, ...(preview ?? { title: `/${name}`, detail: `Try ${command.usage}` }) }];
  }
  return [...commands.values()].filter(item => item.name.startsWith(name) && item.enabled?.() !== false)
    .map(item => ({ id: item.name, title: `/${item.name}`, detail: `Try ${item.usage}` }));
}

export async function runSearchCommand(preview: CommandPreview, context: CommandExecutionContext): Promise<CommandOutcome> {
  if (!preview.execute) throw Error('Complete the command first.');
  const session = recentSession();
  const assertCurrent = () => {
    if (session !== recentSession()) throw Error('Your account changed. Reopen search to try again.');
  };
  const outcome = await preview.execute({ ...context, assertCurrent });
  assertCurrent();
  let undone = false;
  let pending: Promise<void> | undefined;
  return { message: outcome.message, undo: async () => {
    assertCurrent();
    if (undone) return;
    pending ??= outcome.undo().then(() => { undone = true; }).finally(() => { pending = undefined; });
    await pending;
  } };
}
