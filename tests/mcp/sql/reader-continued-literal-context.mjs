import assert from "node:assert/strict";
import { tsImport } from "tsx/esm/api";
import { createRequire } from "node:module";
assert.equal(
  createRequire(import.meta.url)("marked/package.json").version,
  "18.1.2",
);
const { buildMarkdown } = await tsImport(
  "../../../src/reader/doc/markdown.ts",
  import.meta.url,
);
const { DocumentBuilder } = await tsImport(
  "../../../src/reader/doc/document.ts",
  import.meta.url,
);
const final = "The final observation remains ordinary explanatory prose.";
function classify(doc) {
  const b = new DocumentBuilder("markdown");
  buildMarkdown(doc, b);
  const sections = [];
  const collect = (rs) =>
    rs.forEach((r) => {
      sections.push(r);
      collect(r.children);
    });
  collect(b.finish().sections);
  return sections
    .flatMap((s) => s.blocks)
    .filter((b) => JSON.stringify(b).includes(final))
    .map((b) => b.type);
}
const lines = Array.from(
  { length: 1500 },
  (_, i) =>
    "Ordinary prose row " +
    i +
    " describes a synthetic reading without headings.",
);
for (const [kind, opening] of [
  ["plain", "First paragraph."],
  ["htmlComment", "<!--\n~~~text\n-->"],
  ["pre", "<pre>\n~~~text\n</pre>"],
  ["displayMath", "$$\n~~~text\n$$"],
  ["realCode", "~~~text\nshort example\n~~~"],
]) {
  const doc = ["# Lesson", opening, "", ...lines, "", final].join("\n");
  const expected = classify(doc);
  assert.deepEqual(expected, ["paragraph"]);
  {
    const { markdownSections } =
      await import("../../../supabase/functions/reader-import/markdown.ts");
    const parts = await markdownSections(doc, "Lesson");
    const actual = parts.flatMap((p) => classify(p.body));
    console.log(
      JSON.stringify({ kind, expected, actual, sections: parts.length }),
    );
    assert.deepEqual(actual, expected);
  }
}

const { markdownSections } =
  await import("../../../supabase/functions/reader-import/markdown.ts");
for (const [label, open, close] of [
  ["comment", "<!--", "-->"],
  ["pre", "<pre>", "</pre>"],
  ["math", "$$", "$$"],
]) {
  const body = (n) =>
    [
      open,
      ...Array.from({ length: n }, () => "ordinary block content ".repeat(3)),
      "# a literal heading",
      close,
    ].join("\n");
  const prefix = "A short introductory paragraph. ".repeat(1000);
  const fits = body(600),
    parts = await markdownSections(
      ["# Test", prefix, "", fits, "", final].join("\n"),
    );
  assert(
    parts.some((row) => row.body.includes(fits)),
    label + " that fits is kept together across a prospective split",
  );
  assert(parts.every((row) => row.body.length <= 60_000));
  const exact =
    open +
    "\n" +
    "x".repeat(60_000 - open.length - close.length - 2) +
    "\n" +
    close;
  const exactRows = await markdownSections(
    ["# Test", "Prose before.", "", exact, "", "Prose after."].join("\n"),
  );
  assert(
    exactRows.some((section) => section.body === exact),
    label + " exactly at the ceiling is retained intact",
  );
  assert(exactRows.every((section) => section.body.length <= 60_000));
  await assert.rejects(
    markdownSections(["# Test", body(1100), "", final].join("\n")),
    /single HTML or display-math block exceeds/,
    label + " cannot be persisted in corrupted fragments",
  );
}
const opener = "~~~text\n";
const fenceTail =
  "The closing-looking suffix remains part of a long code line.";
const longCode =
  opener +
  "x".repeat(60_000 - opener.length) +
  "~~~\n# example\n" +
  fenceTail +
  "\n~~~\n\n" +
  final;
const longRows = await markdownSections("# Listing\n" + longCode);
assert.deepEqual(
  longRows.flatMap((row) => classify(row.body)),
  ["paragraph"],
);
assert.equal(
  longRows
    .map((row, index) => (index ? row.body.slice(opener.length) : row.body))
    .join(""),
  longCode,
);
assert(longRows.every((row) => row.body.length <= 60_000));
for (const row of longRows.filter((row) => row.body.includes(fenceTail))) {
  const builder = new DocumentBuilder("markdown");
  buildMarkdown(row.body, builder);
  assert(
    builder
      .finish()
      .sections.some((section) =>
        section.blocks.some(
          (block) => block.type === "code" && block.text.includes(fenceTail),
        ),
      ),
  );
}

const { readerImport } = await tsImport(
  "../../../supabase/functions/reader-import/handler.ts",
  import.meta.url,
);
const owner = crypto.randomUUID(),
  pathId = crypto.randomUUID();
const claims = Buffer.from(
  JSON.stringify({ role: "authenticated", sub: owner }),
).toString("base64url");
let writes = 0,
  slots = 0;
const handler = readerImport({
  verifyUser: async () => ({ id: owner }),
  pathExists: async () => true,
  markdownEnabled: async () => true,
  reserve: async () => {
    slots++;
    return true;
  },
  saveMarkdown: async () => {
    writes++;
    return crypto.randomUUID();
  },
});
const response = await handler(
  new Request("http://127.0.0.1/functions/v1/reader-import", {
    method: "POST",
    headers: {
      Authorization: "Bearer test." + claims + ".test",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      pathId,
      title: "Large equation",
      markdown: ["$$", "x + ".repeat(18_000), "$$"].join("\n"),
    }),
  }),
);
assert.equal(response.status, 400);
assert.match(
  (await response.json()).error,
  /single HTML or display-math block exceeds/,
);
assert.equal(writes, 0);
assert.equal(slots, 0);
console.log(
  "PASS fenced-looking lines in completed literals preserve following prose; fitting literal blocks remain intact and oversized HTML or math is refused before saving",
);
