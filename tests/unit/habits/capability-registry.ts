// Keep the inventory independent of migration parsing so N40 catches any drift.
const access = {
  mcpPath: 'First-party owner only. No MCP command or direct MCP table access.',
  exportPolicy: 'Excluded from the portable owner export. Neither goal table is registered in lemma_export_private.resources.',
}

const revisions = {
  ...access,
  deletionPolicy: 'deleteGoal calls habit_delete_goal to remove every revision of an owner’s rule. Account deletion cascades from auth.users.',
}

const controls = {
  ...access,
  deletionPolicy: 'Deletion of either referenced revision cascades to the control, including on goal removal and account deletion.',
}

// src/data/habits/goals.ts uses habit_read_goals_v2 for owner reads. Only
// habit_append_goal and habit_control_goal_v2 append immutable revisions.
export const goalCapabilities = [
  {
    table: 'habit_goal_revisions',
    version: 1,
    columns: {
      user_id: {...revisions, classification: 'derived', appPath: 'The server resolves the first-party owner of the revision.'},
      rule_id: {...revisions, classification: 'command-managed', appPath: 'saveGoal supplies the validated rule ID used by loadGoal and deleteGoal.'},
      version: {...revisions, classification: 'command-managed', appPath: 'saveGoal appends only the next version under the owner and rule lock.'},
      effective_on: {...revisions, classification: 'command-managed', appPath: 'saveGoal supplies the effective day for edits and confirmed backfills. A pause or resume uses the current period.'},
      definition: {...revisions, classification: 'command-managed', appPath: 'saveGoal appends a rule definition or a pause or resume snapshot. loadGoal reads the revision history.'},
      created_at: {...revisions, classification: 'derived', appPath: 'The database timestamps the revision on insertion.'},
    },
  },
  {
    table: 'habit_goal_controls',
    version: 1,
    columns: {
      user_id: {...controls, classification: 'derived', appPath: 'habit_control_goal_v2 resolves the same first-party owner as the revision.'},
      rule_id: {...controls, classification: 'command-managed', appPath: 'saveGoal identifies the existing rule to pause or resume.'},
      version: {...controls, classification: 'derived', appPath: 'habit_control_goal_v2 assigns the version of the newly appended revision.'},
      kind: {...controls, classification: 'command-managed', appPath: 'saveGoal supplies an explicit pause or resume. loadGoal reads the action as control.kind.'},
      source_version: {...controls, classification: 'derived', appPath: 'habit_control_goal_v2 selects the applicable ordinary revision. loadGoal reads control.sourceVersion.'},
    },
  },
] as const
