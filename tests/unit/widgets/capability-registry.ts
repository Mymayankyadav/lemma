// Enumerate the public columns independently of N40's migration parser.
const excluded = 'Excluded from portable owner export. This table is outside the journal and additional export registries.'
const cascade = 'Deleting the package cascades to this row, including when account deletion removes the owner’s packages.'
const proposal = {
  mcpPath: 'proposeWidget sends the tested package to the service-only widget_propose command. The caller receives a proposal receipt without read authority.',
  exportPolicy: excluded,
  deletionPolicy: 'Account deletion cascades from auth.users. Denial or revocation retains the package version.',
}
const decision = {
  mcpPath: 'No MCP decision or direct table access. Only the first-party owner can call widget_decide.',
  exportPolicy: excluded,
  deletionPolicy: cascade,
}
const admission = {
  appPath: 'No direct app read or write. The service records proposal admission separately from owner approval.',
  exportPolicy: excluded,
  deletionPolicy: 'Account deletion cascades from auth.users. A denied proposal can have a record without a package.',
}

export const widgetCapabilities = [
  {
    table: 'widget_packages',
    version: 1,
    columns: {
      user_id: {...proposal, classification: 'derived', appPath: 'widget_versions scopes package history to the authenticated owner.'},
      widget_id: {...proposal, classification: 'command-managed', appPath: 'widgetVersions reads the proposed package identifier from its source.'},
      revision: {...proposal, classification: 'command-managed', appPath: 'prepareReview checks the proposed revision. widget_current returns the active revision.'},
      digest: {...proposal, classification: 'derived', appPath: 'resolveWidget checks the digest against the requested package and its source.'},
      source: {...proposal, classification: 'command-managed', appPath: 'widgetVersions reads the proposed source. prepareReview repeats the fixture checks before approval.'},
      passed: {...proposal, classification: 'derived', appPath: 'widget_versions includes the count of successful service fixture checks for the owner.'},
    },
  },
  {
    table: 'widget_grants',
    version: 1,
    columns: {
      user_id: {...decision, classification: 'derived', appPath: 'widget_decide resolves the first-party owner.'},
      widget_id: {...decision, classification: 'command-managed', appPath: 'The owner approves a specific widget through widget_decide.'},
      digest: {...decision, classification: 'command-managed', appPath: 'widget_decide binds the approval to the selected package digest.'},
      placement: {...decision, classification: 'command-managed', appPath: 'The owner selects a declared run, goal or tutor placement.'},
      slot: {...decision, classification: 'command-managed', appPath: 'The owner approves a specific slot within the placement.'},
      session_id: {...decision, classification: 'derived', appPath: 'widget_decide records the authenticated session from claims. widget_live verifies it without exposing it.'},
      expires_ms: {...decision, classification: 'command-managed', appPath: 'prepareReview supplies a bounded expiry. widget_current returns it only for a live grant.'},
      signature: {...decision, classification: 'credential', appPath: 'widget_sign authenticates the grant on the server. The app receives neither the signature nor its key.'},
      revoked_at: {...decision, classification: 'derived', appPath: 'revokeWidget calls widget_decide. The server timestamps the revocation and widget_versions exposes its status.'},
    },
  },
  {
    table: 'widget_placement_grants',
    version: 1,
    columns: {
      user_id: {...decision, classification: 'derived', appPath: 'widget_placement_decide resolves the first-party owner.'},
      widget_id: {...decision, classification: 'command-managed', appPath: 'The owner approves a specific widget for a search result or Money slot through widget_placement_decide.'},
      digest: {...decision, classification: 'command-managed', appPath: 'widget_placement_decide binds the approval to the selected package digest.'},
      placement: {...decision, classification: 'command-managed', appPath: 'The owner selects the search result or Money widget placement.'},
      slot: {...decision, classification: 'command-managed', appPath: 'The owner approves a specific slot within the placement.'},
      session_id: {...decision, classification: 'derived', appPath: 'widget_placement_decide records the authenticated session from claims. widget_placement_current verifies it without exposing it.'},
      expires_ms: {...decision, classification: 'command-managed', appPath: 'The review supplies a bounded expiry. widget_placement_current returns it only for a live grant.'},
      signature: {...decision, classification: 'credential', appPath: 'The server signs the grant. The app receives neither the signature nor its key.'},
      revoked_at: {...decision, classification: 'derived', appPath: 'Revoking calls widget_placement_decide. The server timestamps the revocation and widget_placement_status exposes its status.'},
    },
  },
  {
    table: 'widget_changes',
    version: 1,
    columns: {
      sequence: {...decision, classification: 'derived', appPath: 'The database assigns the order used by widget_pin to resolve the current choice.'},
      user_id: {...decision, classification: 'derived', appPath: 'widget_decide records the authenticated owner of the decision.'},
      widget_id: {...decision, classification: 'command-managed', appPath: 'The decision identifies the widget reviewed by the owner.'},
      digest: {...decision, classification: 'command-managed', appPath: 'The owner selects a specific version by its digest.'},
      prior_digest: {...decision, classification: 'derived', appPath: 'widget_decide records the previous pin calculated under the owner and widget lock.'},
      placement: {...decision, classification: 'command-managed', appPath: 'The decision names the reviewed placement in the package manifest.'},
      slot: {...decision, classification: 'command-managed', appPath: 'The decision names the exact reviewed slot in that placement.'},
      action: {...decision, classification: 'command-managed', appPath: 'The owner accepts, denies, rolls back or revokes. widget_versions exposes the resulting pin and denial state.'},
      changed_at: {...decision, classification: 'derived', appPath: 'The database timestamps the decision without a client timestamp.'},
    },
  },
  {
    table: 'widget_admissions',
    version: 1,
    columns: {
      user_id: {...admission, classification: 'derived', mcpPath: 'admitWidget supplies the owner resolved from the OAuth caller.'},
      request_key: {...admission, classification: 'command-managed', mcpPath: 'widget_admit records the request key used by widget_denial and widget_propose.'},
      oauth_client: {...admission, classification: 'derived', mcpPath: 'widget_admit binds the record to the caller’s OAuth client identifier.'},
      outcome: {...admission, classification: 'derived', mcpPath: 'widget_admit records the checks. widget_denial or widget_propose can record a terminal outcome.'},
      created_at: {...admission, classification: 'derived', mcpPath: 'The database timestamps admission without an MCP-supplied timestamp.'},
    },
  },
] as const
