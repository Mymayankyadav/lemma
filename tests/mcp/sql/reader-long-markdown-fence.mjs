import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
function classes(text) {
  const builder = new DocumentBuilder("markdown");
  buildMarkdown(text, builder);
  const flat = (s) => s.flatMap((x) => [x, ...flat(x.children)]);
  const sections = flat(builder.finish().sections),
    blocks = sections.flatMap((x) => x.blocks);
  return {
    titles: sections.map((x) => x.title),
    count: blocks.reduce((m, b) => ((m[b.type] = (m[b.type] ?? 0) + 1), m), {}),
    hasExampleHeading: sections.some(
      (x) => x.title === "Expected console output",
    ),
    containsCodeTail: blocks.some(
      (x) =>
        x.type === "code" &&
        JSON.stringify(x).includes("Expected console output"),
    ),
  };
}
try {
  const { owner, project } = await f.student("long-code");
  await f.q(
    "update settings set flags=jsonb_build_object('researchRuns',true) where user_id=$1",
    [owner],
  );
  for (const [count, fence] of [
    [10, "\x60\x60\x60"],
    [1100, "\x60\x60\x60"],
    [1100, "~~~~"],
    [1100, "\x60\x60\x60\x60\x60"],
  ]) {
    const md = [
      "# Notes",
      fence + "text",
      ...Array.from(
        { length: count },
        (_, i) =>
          "normal line " +
          i +
          ": a regular study example in a long code listing.",
      ),
      ...(fence.length > 3 ? [fence.slice(0, 3)] : []),
      "# Expected console output",
      "answer = 42",
      fence,
      "",
      "An explanation follows.",
    ].join("\n");
    const op = randomUUID(),
      sections = await markdownSections(md, "Notebook", op);
    const receipt = await f.as(
      null,
      () =>
        f.value(
          "select public.life_research_import_markdown($1,$2,$3,$4,$5::jsonb,$6) value",
          [owner, project, "Notebook", md, JSON.stringify(sections), op],
        ),
      "service_role",
    );
    const saved = await f.q(
      "select title,body from reader_sections where source_id=$1 and active order by ord",
      [receipt.source_id],
    );
    const src = await f.q(
      "select storage_path,filename,(select count(*) from source_pages where source_id=s.id) page_rows from sources s where id=$1",
      [receipt.source_id],
    );
    assert.equal(src[0].storage_path, null);
    assert.equal(Number(src[0].page_rows), 0);
    assert(saved.every((part) => part.body.length <= 60000));
    const projected = saved.map((part) => classes(part.body));
    assert(
      projected.every((doc) => !doc.hasExampleHeading),
      "code comment in a continued fence became a heading",
    );
    assert(
      projected.some((doc) => doc.containsCodeTail),
      "tail of the original code remains a code block",
    );
    assert(
      projected.at(-1).count.paragraph >= 1,
      "the paragraph after the original closing fence remains prose",
    );
    const original = md.slice("# Notes\n".length);
    const opening = fence + "text\n";
    const rebuilt = saved
      .map((part, i) =>
        i && part.body.startsWith(opening)
          ? part.body.slice(opening.length)
          : part.body,
      )
      .join("");
    assert.equal(
      rebuilt,
      original,
      "every original source character survives; only continued sections need a rendering delimiter",
    );
  }
  console.log(
    "PASS ordinary and oversized backtick/tilde fences retain code, following prose and every original character",
  );
} finally {
  await f.db.close();
}
