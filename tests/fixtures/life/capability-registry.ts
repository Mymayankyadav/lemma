type LifeColumnKind = 'owner-editable' | 'command-managed' | 'derived' | 'credential';
type Policy = {appPath: string; mcpPath: string; exportPolicy: string; deletionPolicy: string};

// Task-local capability documentation follows the Reader fixture pattern. Every
// column still passes the complete migration-derived inventory validator.
const columns = {
  life_row_actions: {
    derived: ['user_id', 'activity_id', 'mail_id'],
    'command-managed': ['target_kind', 'target_id', 'action', 'snoozed_until', 'operation_id'],
  },
  life_rotation_holds: {
    derived: ['user_id', 'activity_id'],
  },
  life_calendar_details: {
    derived: ['user_id', 'id'],
    'command-managed': ['place', 'link'],
  },
  life_memory_proposal_actions: {
    derived: ['user_id', 'request_digest', 'decided_at', 'memory_id', 'memory_updated_at', 'undone_at'],
    'command-managed': ['operation_id', 'proposal_id', 'decision'],
  },
  life_saved_change_undo: {
    derived: ['user_id', 'revision', 'memory_version', 'collection_version', 'expires_at', 'undone_at'],
    'command-managed': ['operation_id', 'resource', 'item_id', 'action', 'inverse'],
  },
  life_today_delivery_pins: {
    derived: ['user_id', 'activity_id', 'message_id', 'followed_at'],
    'command-managed': ['target_kind', 'target_id'],
  },
} as const;

const policies: Record<keyof typeof columns, Policy> = {
  life_rotation_holds: {
    appPath: 'Life triage views retain an owner-triaged provider result during routine rotation, without extending its original expiry.',
    mcpPath: 'No MCP writes. Service-role rotation triggers maintain this owner-scoped bookkeeping.',
    exportPolicy: 'Internal retention marker; no separate export surface.',
    deletionPolicy: 'Removed on source disable/deletion, re-observation, owner hard deletion or original activity TTL expiry.',
  },
  life_row_actions: {
    appPath: 'src/data/life/rowActions.ts: first-party life_triage_command and life_undo_triage; owner reads through Life triage views.',
    mcpPath: 'No direct MCP access. OAuth callers are excluded by first_party_owner.',
    exportPolicy: 'Available only to the first-party owner through the existing portable export. Study and OAuth exports exclude this resource.',
    deletionPolicy: 'Owning account or source mail/activity deletion cascades; explicit commands are reversible through the journal.',
  },
  life_calendar_details: {
    appPath: 'src/data/life/createAction.ts: life_save_calendar stores place/link atomically with the real Calendar block.',
    mcpPath: 'No direct MCP access. Reads and creation require the first-party owner.',
    exportPolicy: 'Available only to the first-party owner through the existing portable export. Study and OAuth exports retain ordinary Calendar records without this metadata.',
    deletionPolicy: 'Calendar block deletion cascades; its journal Undo restores the same metadata and block.',
  },
  life_memory_proposal_actions: {
    appPath: 'src/features/life/memory/memories.ts: private receipt for life_apply_memory_proposal and life_undo_memory_proposal.',
    mcpPath: 'No table access for anon/authenticated/service_role. Only guarded first-party RPCs can use the receipt.',
    exportPolicy: 'Receipt bookkeeping is not exposed in a user-facing export or browser read.',
    deletionPolicy: 'Owning proposal deletion cascades. Undo marks the receipt without retaining the saved memory text.',
  },
  life_saved_change_undo: {
    appPath: 'Saved Memory and Collection first-party commands retain a private inverse for guarded Undo.',
    mcpPath: 'No direct table access, including OAuth and browser service-role impersonation; first-party RPC only.',
    exportPolicy: 'Private inverse payloads are excluded from browser reads and exports; ordinary receipts contain only an operation ID.',
    deletionPolicy: 'Inverse is cleared on Undo. Rows expire after 15 minutes and the one-minute cleanup job purges them; owner deletion cascades.',
  },
  life_today_delivery_pins: {
    appPath: 'src/data/life/todayDelivery.ts: first-party delivery follow/unfollow RPCs and owner Today snapshot.',
    mcpPath: 'First-party only. No direct browser or MCP table access.',
    exportPolicy: 'Retained as a transient selection in Today. No separate export projection.',
    deletionPolicy: 'Owner account deletion, deletion of the activity or indexed mail, and explicit unfollow remove the selection.',
  },
};

export const lifeCapabilities = Object.entries(columns).map(([table, groups]) => ({
  table,
  version: 1,
  columns: Object.fromEntries(Object.entries(groups).flatMap(([classification, fields]) =>
    fields.map(field => [field, {classification: classification as LifeColumnKind, ...policies[table as keyof typeof columns]}]))),
}));

const collectionReferenceProgress = {
  classification: 'command-managed' as LifeColumnKind,
  appPath: 'src/features/life/web/collections.ts: first-party reference status changes through life_collection_reference_status.',
  mcpPath: 'Private first-party progress is excluded from Life MCP collection rows.',
  exportPolicy: 'Excluded from the declared collection CSV columns.',
  deletionPolicy: 'Removed with the reference. Collection removal Undo restores its progress.',
};

export const lifeCapabilityExtensions = {
  life_mail_messages: {
    read_in_life_at: {
      classification: 'command-managed' as LifeColumnKind,
      appPath: 'src/data/life/mailRead.ts: first-party mark-read RPC records opening an indexed message in Life.',
      mcpPath: 'First-party owner read only through the Life mail index. MCP input and output omit this field.',
      exportPolicy: 'Mail open state is part of the retained first-party mail index and is excluded from MCP projections.',
      deletionPolicy: 'Removes the flag with the indexed message on owner deletion, source rotation or expiration.',
    },
  },
  life_collections: {
    version: {
      classification: 'derived' as LifeColumnKind,
      appPath: 'src/features/life/web/collections.ts: owner read and guarded collection change/Undo compare this monotonic revision.',
      mcpPath: 'No direct MCP mutation; the collection RPCs require the first-party owner.',
      exportPolicy: 'Internal concurrency metadata is excluded from the collection CSV, which exports declared columns and reference order.',
      deletionPolicy: 'Removed with its collection; Undo advances the revision so older changes cannot overwrite later edits.',
    },
  },
  life_collection_rows: {
    reference_id: {
      ...collectionReferenceProgress,
      classification: 'derived' as LifeColumnKind,
      appPath: 'Database-assigned identity for first-party progress and guarded Reference changes, independent of order.',
    },
    read_at: collectionReferenceProgress,
    prepared_at: collectionReferenceProgress,
  },
};
