const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { Point } = require("lumine");

const HIGHLIGHTS_PATH = path.join(__dirname, "../..", "grammars", "css-highlights.scm");

describe("CSS Tree-sitter highlights", () => {
  let editor;
  let languageMode;

  beforeEach(async () => {
    await lumine.packages.activatePackage("language-css");
  });

  afterEach(() => editor?.destroy());

  async function setUp(text) {
    editor = await lumine.workspace.open("highlights.css");
    editor.setText(text);
    languageMode = editor.getBuffer().languageMode;
    await languageMode.ready;
  }

  function indexOfOccurrence(needle, occurrence = 0) {
    const text = editor.getText();
    let index = -1;
    for (let count = 0; count <= occurrence; count++) {
      index = text.indexOf(needle, index + 1);
    }
    assert.notEqual(index, -1);
    return index;
  }

  function scopesIn(needle, offset = 0, occurrence = 0) {
    const index = indexOfOccurrence(needle, occurrence) + offset;
    const point = editor.getBuffer().positionForCharacterIndex(index);
    return editor.scopeDescriptorForBufferPosition(point).getScopesArray();
  }

  async function rawCaptures(startRow, endRow) {
    const options =
      startRow == null
        ? undefined
        : {
            startPosition: new Point(startRow, 0),
            endPosition: new Point(endRow, 0),
          };
    const capturesQuery = await editor.getGrammar().getQuery("highlightsQuery");
    const queryRoot = editor.getSyntaxNodeAtBufferPosition([0, 0], (node) => !node.parent);
    const raw = capturesQuery.captures(queryRoot, options);
    if (!options) return raw;
    // Range execution must stay bounded; apply the public resolver's scope
    // predicates to the same capture candidates before counting rendered scopes.
    assert.ok(raw.length <= 80);
    const candidates = new Set(raw.map(({ patternIndex, node }) => `${patternIndex}/${node.id}`));
    const queryCaptures = (await editor.getGrammar().getQuery("highlightsQuery")).captures(
      editor.languageMode.tree.rootNode,
      {},
    );
    return queryCaptures.filter(({ patternIndex, node }) =>
      candidates.has(`${patternIndex}/${node.id}`),
    );
  }

  it("preserves selector, function, argument, variable, URL, and recovery scopes", async () => {
    await setUp(
      [
        "article::after {",
        "  --accent: #abc;",
        "  color: var(--accent, red);",
        "  display: block;",
        "  background: url(assets/image.png);",
        "  transform: translate(calc(100% - 1px), 0);",
        '  content: "value";',
        "}",
        "a { color: red !i }",
      ].join("\r\n"),
    );

    assert.ok(scopesIn("article").includes("entity.name.tag.css"));
    assert.ok(scopesIn("after").includes("entity.other.attribute-name.pseudo-element.css"));
    assert.ok(!scopesIn("after").includes("entity.name.tag.css"));
    assert.ok(scopesIn("--accent", 0, 0).includes("variable.other.assignment.css"));
    assert.ok(scopesIn("var").includes("support.function.var.css"));
    assert.ok(scopesIn("--accent", 0, 1).includes("variable.css"));
    assert.ok(scopesIn("red", 0, 0).includes("variable.css"));
    assert.ok(!scopesIn("block").includes("variable.css"));
    assert.ok(scopesIn("assets/image.png").includes("string.unquoted.css"));
    assert.ok(
      scopesIn("url(", 3).includes("punctuation.definition.arguments.begin.bracket.round.css"),
    );
    assert.ok(
      scopesIn("assets/image.png)", "assets/image.png".length).includes(
        "punctuation.definition.arguments.end.bracket.round.css",
      ),
    );
    assert.ok(scopesIn('"value"').includes("punctuation.definition.string.begin.css"));
    assert.ok(
      scopesIn('"value"', '"value"'.length - 1).includes("punctuation.definition.string.end.css"),
    );
    assert.ok(scopesIn("!i").includes("meta.property-value.css"));
  });

  it("returns local argument and value captures when calls start before the viewport", async () => {
    await setUp(
      [
        "a {",
        "  color: var(",
        "    --accent,",
        "    red",
        "  );",
        "  background: url(",
        "    assets/image.png",
        "  );",
        "}",
      ].join("\n"),
    );

    const variableCaptures = (await rawCaptures(2, 5)).filter((capture) =>
      [
        "variable.css",
        "punctuation.definition.arguments.begin.bracket.round.css",
        "punctuation.definition.arguments.end.bracket.round.css",
      ].includes(capture.name),
    );
    assert.equal(
      variableCaptures.every(
        (capture) => capture.node.startPosition.row >= 2 && capture.node.startPosition.row < 5,
      ),
      true,
    );
    assert.equal(variableCaptures.filter((capture) => capture.name === "variable.css").length, 2);
    assert.equal(
      variableCaptures.some(
        (capture) =>
          capture.name === "punctuation.definition.arguments.end.bracket.round.css" &&
          capture.node.startPosition.row === 4,
      ),
      true,
    );

    const urlCaptures = (await rawCaptures(6, 8)).filter((capture) =>
      [
        "string.unquoted.css",
        "punctuation.definition.arguments.begin.bracket.round.css",
        "punctuation.definition.arguments.end.bracket.round.css",
      ].includes(capture.name),
    );
    assert.equal(
      urlCaptures.every(
        (capture) => capture.node.startPosition.row >= 6 && capture.node.startPosition.row < 8,
      ),
      true,
    );
    assert.equal(
      urlCaptures.some(
        (capture) => capture.name === "string.unquoted.css" && capture.node.startPosition.row === 6,
      ),
      true,
    );
    assert.equal(
      urlCaptures.some(
        (capture) =>
          capture.name === "punctuation.definition.arguments.end.bracket.round.css" &&
          capture.node.startPosition.row === 7,
      ),
      true,
    );
  });

  it("keeps tile captures bounded and local inside a large arguments parent", async () => {
    const lines = ["a {", "  color: var("];
    for (let index = 0; index < 6000; index++) lines.push(`    value${index},`);
    lines.push("    fallback", "  );", "}");
    await setUp(lines.join("\r\n"));

    const captures = await rawCaptures(3000, 3006);
    const localCaptures = captures.filter((capture) => capture.node.startPosition.row >= 3000);
    assert.ok(captures.length <= 24);
    // Raw query captures include both value classifications before scope predicates run.
    assert.equal(localCaptures.length, 18);
    assert.equal(
      localCaptures.every((capture) => capture.node.startPosition.row < 3006),
      true,
    );
  });

  it("keeps rule-set block punctuation leaf-rooted inside a large block", async () => {
    const lines = [".selector {"];
    for (let index = 0; index < 6000; index++) lines.push(`  --property-${index}: ${index};`);
    lines.push("}");
    await setUp(lines.join("\r\n"));

    assert.ok(
      editor
        .scopeDescriptorForBufferPosition([0, lines[0].indexOf("{")])
        .getScopesArray()
        .includes("punctuation.section.property-list.begin.bracket.curly.css"),
    );
    assert.ok(
      editor
        .scopeDescriptorForBufferPosition([6001, 0])
        .getScopesArray()
        .includes("punctuation.section.property-list.end.bracket.curly.css"),
    );

    const captures = await rawCaptures(3000, 3006);
    const localCaptures = captures.filter((capture) => capture.node.startPosition.row >= 3000);
    assert.ok(captures.length <= 80);
    assert.ok(localCaptures.length > 0);
    assert.equal(
      localCaptures.every((capture) => capture.node.startPosition.row < 3006),
      true,
    );

    const query = fs.readFileSync(HIGHLIGHTS_PATH, "utf8");
    assert.ok(query.includes('(#is? test.typeAt "parent.parent rule_set")'));
    assert.doesNotMatch(query, /\(rule_set\s+\(block\s+"[{}]"/);
  });

  it("keeps unbounded contexts leaf-rooted and the bounded pseudo-element structural", () => {
    const query = fs.readFileSync(HIGHLIGHTS_PATH, "utf8").replaceAll("\r\n", "\n");

    assert.ok(query.includes('(#is? test.childOfType "block")'));
    assert.ok(query.includes('(#is? test.childOfType "stylesheet")'));
    assert.ok(query.includes('(#is? test.typeAt "parent arguments")'));
    assert.ok(query.includes('(#is? test.typeAt "previousNamedSibling declaration")'));
    assert.ok(query.includes('(pseudo_element_selector\n  "::"\n  (tag_name) @_IGNORE_'));
    assert.equal(query.match(/test\.descendantOfNodeWithData/g).length, 2);
  });
});
