const attachment = {
  mcpPath: 'The service-only tutor_widget_command checks a completed grant or connector reply against the current tutor approval. MCP has no direct table access.',
  exportPolicy: 'Included for the owner through lemma_export_private.additional_tables. No attachment column is redacted.',
  deletionPolicy: 'A question or reply deletion marker purges the binding. Account, checkpoint, thread, turn, reply, package or grant deletion cascades to it.',
}

export const tutorCapabilities = [
  {
    table: 'tutor_reply_widgets',
    version: 1,
    columns: {
      user_id: {...attachment, classification: 'derived', appPath: 'tutor_widget_refs resolves the first-party owner and returns only that owner’s matching references.'},
      checkpoint_id: {...attachment, classification: 'derived', appPath: 'The writer takes the checkpoint from the thread. tutorThreadWidgets requests the current checkpoint.'},
      thread_id: {...attachment, classification: 'derived', appPath: 'The writer follows the turn to its thread and tutor_widget_refs rechecks membership.'},
      turn_id: {...attachment, classification: 'derived', appPath: 'tutorThreadWidgets matches the returned reference to the completed turn.'},
      generation: {...attachment, classification: 'derived', appPath: 'The writer binds the completed attempt generation. The reader checks it against the stored turn.'},
      message_id: {...attachment, classification: 'derived', appPath: 'tutorThreadWidgets matches the returned message ID to the durable reply.'},
      widget_id: {...attachment, classification: 'command-managed', appPath: 'resolveTutorWidget resolves the proposed widget only under current owner approval.'},
      revision: {...attachment, classification: 'command-managed', appPath: 'The proposed revision must match the approved package version returned by tutor_widget_refs.'},
      digest: {...attachment, classification: 'command-managed', appPath: 'The proposed digest must match the package, current pin and live tutor grant.'},
      placement: {...attachment, classification: 'derived', appPath: 'The database constrains every attachment to the tutor placement.'},
      slot: {...attachment, classification: 'derived', appPath: 'The database generates the slot from the checkpoint ID and the reader requires a matching grant.'},
      fallback: {...attachment, classification: 'command-managed', appPath: 'tutor_widget_refs returns the text equivalent only if it remains in the completed reply.'},
    },
  },
] as const
