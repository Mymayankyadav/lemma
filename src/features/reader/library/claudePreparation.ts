import type { QueryClient } from '@tanstack/react-query';

/** The Library reads saved Explained and Crash layers, including writes made in a chat. */
export function refreshClaudePreparation(client: QueryClient) {
  return client.invalidateQueries({ queryKey: ['reader-library'] });
}
