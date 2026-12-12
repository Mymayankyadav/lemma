import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownSections } from "../../../supabase/functions/reader-import/markdown.ts";

test("literal HTML, comments and display equations retain their body and do not create outline headings", async () => {
  for (const literal of [
    "<pre>\n# example configuration comment\n</pre>",
    "<!--\n# Draft note\nNot an outline heading\n-->",
    "$$\nx\n---\ny\n$$",
    "<table>\n# literal row\n</table>",
    "<div>\n# literal HTML\n</div>",
    "<?example\n# literal processing instruction\n?>",
    "<![CDATA[\n# literal text\n]]>",
    "<!DOCTYPE\n# literal declaration\n>",
    '<custom-element a="x">\n# literal custom content\n</custom-element>',
    "```html\n<pre>\n# sample\n```",
  ]) {
    const md = "# Methods\n\n" + literal + "\n\nResults\n-------\nConclusion.";
    const rows = await markdownSections(md, "Document", "stable-test");
    assert.deepEqual(
      rows.map((x) => x.title),
      ["Methods", "Results"],
      literal,
    );
    assert.equal(
      rows[0].body,
      literal,
      "all literal delimiters survive import",
    );
    assert.equal(rows[1].parent_id, rows[0].id);
  }
  const resumed = await markdownSections(
    "# Outer\n\n<section>\nbody\n\n# Real heading after blank",
    "Doc",
    "html-blank",
  );
  assert.deepEqual(
    resumed.map((x) => x.title),
    ["Outer", "Real heading after blank"],
  );
  const unclosed = await markdownSections(
    "# Methods\n\n$$ not closed\n\n## Results",
    "Document",
    "unclosed",
  );
  assert.deepEqual(
    unclosed.map((s) => s.title),
    ["Methods", "Results"],
  );
});
