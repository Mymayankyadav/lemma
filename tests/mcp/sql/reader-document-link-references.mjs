import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { marked } from "marked";
import { tsImport } from "tsx/esm/api";
import { openReaderDb } from "./fixtures/reader.mjs";
import { markdownSections } from "../../../supabase/functions/reader-import/markdown.ts";
const { buildMarkdown } = await tsImport(
  "../../../src/reader/doc/markdown.ts",
  import.meta.url,
);
const { DocumentBuilder } = await tsImport(
  "../../../src/reader/doc/document.ts",
  import.meta.url,
);
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {
  connector: true,
});
function output(md) {
  const b = new DocumentBuilder("markdown");
  buildMarkdown(md, b);
  const x = b.finish(),
    href = [],
    literal = [];
  function visit(y) {
    if (!y || typeof y !== "object") return;
    if (y.type === "link") href.push(y.href);
    if (y.type === "text" && typeof y.text === "string") literal.push(y.text);
    Object.values(y).forEach(visit);
  }
  visit(x.sections);
  return { href, literal: literal.join(" ") };
}
try {
  const { owner, project } = await f.student("reference-links");
  await f.q(
    "update settings set flags=jsonb_build_object('researchRuns',true) where user_id=$1",
    [owner],
  );
  const doc = "https://example.org/study/regular-paragraphs";
  const cases = [
    [
      "cross-heading reference",
      [
        "# Argument",
        "",
        "Read [the proof][paper].",
        "",
        "# References",
        "",
        "[paper]: " + doc,
      ],
    ],
    [
      "preceding heading definition",
      [
        "# References",
        "",
        "[paper]: " + doc,
        "",
        "# Argument",
        "",
        "Read [the proof][paper].",
      ],
    ],
    [
      "first global definition wins",
      [
        "# References",
        "",
        "[paper]: " + doc,
        "",
        "# Argument",
        "",
        "Read [the proof][paper].",
        "",
        "[paper]: https://example.org/alternate",
      ],
    ],
    [
      "display math cannot define a link",
      [
        "# Math",
        "",
        "$$",
        "",
        "[paper]: https://example.org/math-literal",
        "",
        "$$",
        "",
        "# Argument",
        "",
        "Read [the proof][paper].",
        "",
        "# References",
        "",
        "[paper]: " + doc,
      ],
    ],
    [
      "multiline label",
      [
        "# Argument",
        "",
        "Read [the proof][multi line].",
        "",
        "# References",
        "",
        "[multi",
        "line]: " + doc,
      ],
    ],
    [
      "same-section reference",
      [
        "# Argument",
        "",
        "Read [the proof][paper].",
        "",
        "[paper]: " + doc,
        "",
        "# References",
        "",
        "Bibliography.",
      ],
    ],
    [
      "collapsed reference",
      [
        "# Argument",
        "",
        "Read [paper][].",
        "",
        "# References",
        "",
        "[paper]: " + doc,
      ],
    ],
    [
      "shortcut reference",
      [
        "# Argument",
        "",
        "Read [PAPER].",
        "",
        "# References",
        "",
        "[paper]: " + doc,
      ],
    ],
    [
      "literal definitions are inert",
      [
        "# Samples",
        "",
        "~~~md",
        "[paper]: https://example.org/code",
        "~~~",
        "",
        "<pre>",
        "[paper]: https://example.org/html",
        "</pre>",
        "",
        "    [paper]: https://example.org/indent",
        "",
        "# Argument",
        "",
        "Read [paper].",
        "",
        "# References",
        "",
        "[paper]: " + doc,
      ],
    ],
    [
      "link and code across the size boundary",
      [
        "# Argument",
        "",
        "[paper]",
        "",
        "~~~~text",
        ...Array.from(
          { length: 2200 },
          () => "[paper] remains a literal inside the listing.",
        ),
        "~~~~",
        "",
        "# References",
        "",
        "[paper]: " + doc,
      ],
    ],
    [
      "first title and URL after a continuation",
      [
        "# References",
        "",
        "[paper]: " + doc + ' "Original title"',
        "",
        "# Argument",
        "",
        "x".repeat(59_950),
        "",
        "Read [the proof][paper].",
        "",
        "[paper]: " + doc + ' "Later title"',
      ],
    ],
    [
      "inline link",
      [
        "# Argument",
        "",
        "Read [the proof](" + doc + ").",
        "",
        "# References",
        "",
        "Bibliography.",
      ],
    ],
  ];
  for (const [name, lines] of cases) {
    const md = lines.join("\n"),
      op = randomUUID(),
      sections = await markdownSections(md, "Reference notes", op);
    const receipt = await f.as(
      null,
      () =>
        f.value(
          "select public.life_research_import_markdown($1,$2,$3,$4,$5::jsonb,$6) value",
          [owner, project, "Reference notes", md, JSON.stringify(sections), op],
        ),
      "service_role",
    );
    const saved = await f.q(
      "select ord,title,body from reader_sections where source_id=$1 and active order by ord",
      [receipt.source_id],
    );
    const src = await f.q(
      "select storage_path,(select count(*) from source_pages where source_id=s.id) page_rows from sources s where id=$1",
      [receipt.source_id],
    );
    const whole = output(md),
      stored = saved.map((x) => ({ title: x.title, ...output(x.body) }));
    assert.deepEqual(whole.href, [doc]);
    assert.deepEqual(
      stored.flatMap((row) => row.href),
      whole.href,
      name + " retains canonical targets after native storage",
    );
    assert(saved.every((row) => row.body.length <= 60_000));
    assert.equal(src[0].storage_path, null);
    assert.equal(Number(src[0].page_rows), 0);
    if (name === "first title and URL after a continuation") {
      const titles = (text) => {
        const result = [];
        marked.walkTokens(marked.lexer(text), (token) => {
          if (token.type === "link") result.push(token.title);
        });
        return result;
      };
      assert.deepEqual(titles(md), ["Original title"]);
      assert.deepEqual(
        saved.flatMap((section) => titles(section.body)),
        titles(md),
      );
    }
    console.log(
      JSON.stringify({
        name,
        canonical: whole.href,
        stored: stored.flatMap((row) => row.href),
      }),
    );
  }
  console.log(
    "PASS preceding, following, local and inline link cases match the canonical Reader after native section storage",
  );
} finally {
  await f.db.close();
}
