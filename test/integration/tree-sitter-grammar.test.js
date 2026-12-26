const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

describe("WASM Tree-sitter CSS grammar", () => {
  let editor;

  beforeEach(async () => {
    await lumine.packages.activatePackage("language-css");
  });

  afterEach(() => {
    editor?.destroy();
    editor = null;
  });

  async function setText(text) {
    editor ??= await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.css"));
    editor.setText(text);
    const mode = editor.getBuffer().getLanguageMode();
    await mode.ready;
    await mode.atGrammarSettlement();
    return mode;
  }

  function callInjection() {
    return lumine.grammars.grammarForScopeName("source.css").injectionPointsByType
      .call_expression[0];
  }

  const hyperlinkLayers = (mode) =>
    mode.getAllInjectionLayers().filter((layer) => layer.grammar.scopeName === "text.hyperlink");

  it("passes grammar tests", async () => {
    await runGrammarTests(
      path.join(__dirname, "../../spec/fixtures", "sample.css"),
      /\/\*/,
      /\*\//,
    );
    await runGrammarTests(
      path.join(__dirname, "../../spec/fixtures", "ends-in-tag-name.css"),
      /\/\*/,
      /\*\//,
    );
  });

  it("keeps argument, var, URL, and incomplete-value scopes with context-aware queries", async () => {
    editor = await lumine.workspace.open();
    const text = "a { color: var(--accent); background: url(asset.png); color: red !i }";
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.css"));
    editor.setText(text);
    await editor.languageMode.ready;

    const scopesAt = (needle, offset = 0) => {
      const index = text.indexOf(needle) + offset;
      const point = editor.getBuffer().positionForCharacterIndex(index);
      return editor.scopeDescriptorForBufferPosition(point).getScopesArray();
    };

    assert.ok(
      scopesAt("var(", 3).includes("punctuation.definition.arguments.begin.bracket.round.css"),
    );
    assert.ok(scopesAt("--accent").includes("variable.css"));
    assert.ok(scopesAt("asset.png").includes("string.unquoted.css"));
    assert.ok(scopesAt("!i").includes("meta.property-value.css"));
  });

  it("uses actual function-name nodes for unquoted URLs, comments and incomplete calls", async () => {
    const point = callInjection();
    const url = "https://example.com/image.png";
    for (const text of [
      `@import url(${url});`,
      `a { background: URL(${url}); }`,
      `a { background: Url(${url}); }`,
      `a { background: /* before */url(${url}); }`,
      `a { background: url/* between */(${url}); }`,
      `a { background: url(/* inside */${url}); }`,
      `a { background: url(${url} }`,
    ]) {
      const mode = await setText(text);
      const calls = mode.tree.rootNode.descendantsOfType("call_expression");
      assert.equal(calls.length, 1, text);
      assert.equal(calls[0].firstNamedChild.type, "function_name");
      assert.deepEqual(
        point.content(calls[0]).map((node) => node.text),
        [url],
        text,
      );
    }
    const mode = await setText(`a { background: !url(${url}); }`);
    assert.equal(mode.tree.rootNode.hasError, true);
    assert.deepEqual(mode.tree.rootNode.descendantsOfType("call_expression"), []);
    for (const error of mode.tree.rootNode.descendantsOfType("ERROR"))
      assert.equal(point.content(error), null);
  });

  it("rejects non-URL functions locally and leaves a nested URL to its own call", async (t) => {
    const mode = await setText(
      "a { color: rgb(1,2,3); width: calc(var(--x)); background: calc(url(https://example.com/a)); }",
    );
    const point = callInjection();
    for (const node of mode.tree.rootNode.descendantsOfType("call_expression")) {
      if (node.firstNamedChild.text === "url") {
        assert.deepEqual(
          point.content(node).map((value) => value.text),
          ["https://example.com/a"],
        );
      } else {
        t.mock.method(node, "descendantsOfType");
        assert.equal(point.content(node), null);
        assert.ok(!(node.descendantsOfType.mock.callCount() > 0));
      }
    }
  });

  it("colorizes unquoted import and property URLs with the hyperlink grammar", async () => {
    await lumine.packages.activatePackage("language-hyperlink");
    const text =
      "@import url(https://example.com/style.css);\na { background: URL(https://example.com/image.png); }";
    const mode = await setText(text);
    assert.equal(hyperlinkLayers(mode).length, 2);
    for (const url of ["https://example.com/style.css", "https://example.com/image.png"]) {
      const position = editor.getBuffer().positionForCharacterIndex(text.indexOf(url));
      assert.ok(
        editor
          .scopeDescriptorForBufferPosition(position)
          .getScopesArray()
          .includes("markup.underline.link.hyperlink"),
      );
    }
  });

  it("does not add a call injection around a quoted URL or an outer non-URL function", async () => {
    await lumine.packages.activatePackage("language-hyperlink");
    const mode = await setText(
      '/* https://example.com/comment */ a { background: url("https://example.com/quoted.png"); mask: calc(url(https://example.com/nested.png)); }',
    );
    const point = callInjection();
    const calls = mode.tree.rootNode.descendantsOfType("call_expression");
    assert.deepEqual(point.content(calls[0]), []);
    assert.equal(point.content(calls[1]), null);
    assert.equal(hyperlinkLayers(mode).length, 3);
    assert.equal(
      hyperlinkLayers(mode).filter((layer) => layer.injectionPoint.type === "call_expression")
        .length,
      1,
    );
    for (const url of ["https://example.com/quoted.png", "https://example.com/comment"]) {
      const position = editor.getBuffer().positionForCharacterIndex(editor.getText().indexOf(url));
      assert.ok(
        editor
          .scopeDescriptorForBufferPosition(position)
          .getScopesArray()
          .includes("markup.underline.link.hyperlink"),
      );
    }
  });

  it("updates URL layers and link scopes when the function name changes", async () => {
    await lumine.packages.activatePackage("language-hyperlink");
    const mode = await setText("a { background: var(https://example.com/image.png); }");
    assert.equal(hyperlinkLayers(mode).length, 0);
    const buffer = editor.getBuffer();
    const index = editor.getText().indexOf("var(");
    buffer.setTextInRange(
      [buffer.positionForCharacterIndex(index), buffer.positionForCharacterIndex(index + 3)],
      "url",
    );
    await mode.atTransactionEnd();
    assert.equal(hyperlinkLayers(mode).length, 1);
    const position = buffer.positionForCharacterIndex(editor.getText().indexOf("https://"));
    assert.ok(
      editor
        .scopeDescriptorForBufferPosition(position)
        .getScopesArray()
        .includes("markup.underline.link.hyperlink"),
    );
    buffer.setTextInRange(
      [buffer.positionForCharacterIndex(index), buffer.positionForCharacterIndex(index + 3)],
      "var",
    );
    await mode.atTransactionEnd();
    assert.equal(hyperlinkLayers(mode).length, 0);
    assert.ok(
      !editor
        .scopeDescriptorForBufferPosition(position)
        .getScopesArray()
        .includes("markup.underline.link.hyperlink"),
    );
  });
});
