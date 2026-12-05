// OS-L29's reader inventory is app-scoped while the reader connector lands separately.
type ReaderColumnKind = 'owner-editable' | 'command-managed' | 'derived';
const columns = {
  reader_sections: {
    'owner-editable': ['parent_id', 'ord', 'kind', 'label', 'title', 'page_from', 'page_to', 'anchor', 'body', 'words', 'minutes'],
    'command-managed': ['id'],
    derived: ['user_id', 'source_id', 'structure_version', 'active', 'tsv'],
  },
  reader_layers: {
    'owner-editable': ['body', 'refs'],
    'command-managed': ['section_id', 'layer', 'author', 'handoff_id', 'stale', 'cleared'],
    derived: ['id', 'user_id', 'source_id', 'version', 'tsv'],
  },
  reader_marks: {
    'owner-editable': ['section_id', 'kind', 'layer', 'colour', 'anchor', 'note'],
    'command-managed': ['id'],
    derived: ['user_id', 'source_id', 'version'],
  },
  reader_positions: {
    'owner-editable': ['section_id', 'layer', 'anchor'],
    derived: ['id', 'user_id', 'source_id', 'version'],
  },
  reader_progress: {
    'owner-editable': ['status', 'seconds_read'],
    'command-managed': ['section_id', 'layer'],
    derived: ['id', 'user_id', 'source_id', 'version'],
  },
  reader_figures: {
    'owner-editable': ['section_id', 'anchor', 'spec', 'caption'],
    'command-managed': ['id', 'author'],
    derived: ['user_id', 'source_id', 'version'],
  },
  reader_checks: {
    'owner-editable': ['section_id', 'plan_id', 'block_id', 'questions'],
    'command-managed': ['id'],
    derived: ['user_id', 'source_id', 'version'],
  },
  reader_check_answers: {
    'owner-editable': ['answer'],
    'command-managed': ['check_id', 'question_id'],
    derived: ['id', 'user_id', 'source_id', 'version'],
  },
  reader_plans: {
    'owner-editable': ['goal', 'ends_at', 'minutes', 'blocks', 'exam_id'],
    'command-managed': ['id'],
    derived: ['user_id', 'source_id', 'exam_project_id', 'version'],
  },
  reader_turns: {
    'owner-editable': ['section_id', 'layer', 'anchor', 'question'],
    'command-managed': ['id', 'state', 'answer', 'answer_refs', 'figure_id', 'check_id'],
    derived: ['user_id', 'source_id', 'version', 'tsv'],
  },
} as const;

export const readerCapabilities = Object.entries(columns).map(([table, groups]) => {
  const telemetry = table === 'reader_positions' || table === 'reader_progress';
  return {
    table,
    version: 1,
    columns: Object.fromEntries(Object.entries(groups).flatMap(([classification, fields]) =>
      fields.map(field => [field, {
        classification: classification as ReaderColumnKind,
        appPath: 'src/data/reader.ts owner reads and reader_command',
        mcpPath: 'Reader connector access is scheduled in OS-L35',
        exportPolicy: telemetry ? 'Owner export through additional_tables' : 'Owner export through lemma_undo_tables',
        deletionPolicy: telemetry ? 'Owner purge or section cascade' : 'Owner purge, source cascade, and journal undo',
      }])
    )),
  };
});
