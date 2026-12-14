export type WorkspaceCandidate = {version: string; path: string; kind: 'staging' | 'object'};
export interface WorkspaceCleanup {
  candidates(): Promise<WorkspaceCandidate[]>;
  claim(candidate: WorkspaceCandidate): Promise<string | null>;
  remove(path: string): Promise<void>;
  record(candidate: WorkspaceCandidate, removed: boolean, claim: string): Promise<void>;
}

export async function driveWorkspaceCleanup(db: WorkspaceCleanup) {
  let removed = 0, failed = 0;
  for (const candidate of await db.candidates()) {
    // The list may predate an admission; only a current database claim permits deletion.
    const claim = await db.claim(candidate);
    if (claim === null) continue;
    let success = false;
    try {
      await db.remove(candidate.path);
      success = true;
    } catch {
      // Keep the candidate live and record the attempt for the next cron tick.
    }
    await db.record(candidate, success, claim);
    if (success) removed++;
    else failed++;
  }
  return {removed, failed};
}
