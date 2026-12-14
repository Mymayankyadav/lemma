export type WorkspaceCandidate = {version: string; path: string; kind: 'staging' | 'object'};
export interface WorkspaceCleanup {
  candidates(): Promise<WorkspaceCandidate[]>;
  remove(path: string): Promise<void>;
  record(candidate: WorkspaceCandidate, removed: boolean): Promise<void>;
}

export async function driveWorkspaceCleanup(db: WorkspaceCleanup) {
  let removed = 0, failed = 0;
  for (const candidate of await db.candidates()) {
    let success = false;
    try {
      await db.remove(candidate.path);
      success = true;
    } catch {
      // Keep the candidate live and record the attempt for the next cron tick.
    }
    await db.record(candidate, success);
    if (success) removed++;
    else failed++;
  }
  return {removed, failed};
}
