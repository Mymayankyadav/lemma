// Enumerate the public columns independently of N40's migration parser.
const send = {
  mcpPath: 'No assistant reads or writes this table. The app calls page_send, page_inbox and page_open for its own account.',
  exportPolicy: 'Not exported. The row is deleted when the page is opened, and after 24 hours at the latest.',
  deletionPolicy: 'Deleted by page_open or after 24 hours. Removing the device or the account cascades to the row.',
}
const finding = {
  exportPolicy: 'Displayed in the owner Research page; the finding belongs to its source in the independently exported Reader document.',
  deletionPolicy: 'Cascades when the source, the research run or the owning account is deleted.',
}

export const lineCapabilities = [
  {
    table: 'page_sends',
    version: 1,
    columns: {
      id: {...send, classification: 'derived', appPath: 'page_inbox returns the identifier to the receiving device. page_open takes it back.'},
      user_id: {...send, classification: 'derived', appPath: 'page_send resolves the first-party owner.'},
      device_id: {...send, classification: 'command-managed', appPath: 'The owner chooses one of their own devices in page_send.'},
      address: {...send, classification: 'command-managed', appPath: 'page_send stores the address of the page. Only page_open returns it, once.'},
      title: {...send, classification: 'command-managed', appPath: 'page_inbox and the notice on the receiving device show the title.'},
      created_at: {...send, classification: 'derived', appPath: 'page_inbox shows the time and leaves out rows older than 24 hours.'},
    },
  },
  {
    table: 'life_research_findings',
    version: 1,
    columns: {
      run_id: {...finding, classification: 'derived', appPath: 'First-party owner read. The owning research run.',
        mcpPath: 'Gateway metadata. Set from the run that the source belongs to.'},
      source_id: {...finding, classification: 'derived', appPath: 'First-party owner read. The report shows the finding beside this source.',
        mcpPath: 'Gateway metadata. Set from the source that was saved in the same command.'},
      line: {...finding, classification: 'command-managed', appPath: 'First-party owner read in the report.',
        mcpPath: 'Written with a source through the owner-scoped Research tool.'},
      confidence: {...finding, classification: 'command-managed', appPath: 'First-party owner read. The report shows it in words beside the source.',
        mcpPath: 'Written with a source through the owner-scoped Research tool.'},
    },
  },
]
