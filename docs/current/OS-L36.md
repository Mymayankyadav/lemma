## OS-L36 Ask the book and Read with Claude

The existing default-off `reader` flag gates the passage actions in Original, Explained and Crash. The toolbar offers Explain, Example, Visualise, Highlight, Note, Card and Quiz me. The Ask actions record the layer, section, selected quote, context, Unicode offsets and PDF page. The highlight and note use Reader marks. Card uses the Path's regular flashcard writer.

Ask uses a bottom sheet on phones and the side pane on wide screens. It reloads saved passage conversations and polls the open conversation every three seconds. Answers render with KaTeX, Reader figures, an inline quick check and links to the original citations. A learner can save an answer as a note or use it to draft a flashcard. Follow-up questions use the same anchor.

Read with Claude starts the book's OS-L35 handoff and opens the prefilled Claude prompt. The status panel shows when the chat joins, the section it follows and the session's saved writes. Stop sharing revokes the handoff. The session journal supports undo, and new Explained and Crash rows refresh Library preparation progress. Opening Ask without an attached chat prefills Claude with the passage and the question.

### Done-line evidence

| Requirement | Verification |
| --- | --- |
| Passage actions and versioned Ask | `ask-anchors.test.ts` covers the three layers, PDF pages, repeated quotes, math DOM, multiple blocks and Unicode offsets. `ask-model.test.ts` checks the request envelope, intent, conversation grouping and prompts. |
| Live pinned conversation on phone and wide | `reader-ask.spec.ts` selects a passage, sends Explain, sees the waiting turn, then reads the reply after the fake connector's SQL update. It checks KaTeX, the interactive figure, the quick check, notes, cards, follow-up and original citations. |
| Sharing and fallback | `reader-ask.spec.ts` checks the exact read-along prompt, waiting and listening, the journal, a handoff surviving section navigation, and stopping it. It checks prefilled questions with no attached chat, including a selection from a phone PDF sheet. |
| Library preparation | The reader invalidates the Library's coverage query on journal changes. Library's selected-book view reads saved `reader_layers`; `ask-model.test.ts` checks journal classification and invalidation of that exact query family. |
| Accessibility and existing reading flows | `reader-ask.spec.ts` runs axe on the phone sheets and wide panel. `reader-read.spec.ts` checks the remaining reader navigation and PDF behavior on phone, iPad and desktop. |

Nothing left in OS-L36. The owner check is to start Read with Claude on a real book and ask about a passage after merge.
