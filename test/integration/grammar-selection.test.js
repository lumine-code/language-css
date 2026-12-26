const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
// A stylesheet modeline and an ordinary extension resolve to the same parser.

describe("CSS grammar selection", () => {
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-css");
  });

  it("prefers the Tree-sitter grammar for a file with a modeline", () => {
    const grammar = lumine.grammars.selectGrammar("sample.css", "/* -*- mode: css -*- */\na {}\n");

    assert.equal(grammar.scopeName, "source.css");
    assert.equal(grammar.constructor.name, "TreeSitterGrammar");
  });

  it("prefers the Tree-sitter grammar for a file without one", () => {
    const grammar = lumine.grammars.selectGrammar("sample.css", "a {}\n");

    assert.equal(grammar.scopeName, "source.css");
    assert.equal(grammar.constructor.name, "TreeSitterGrammar");
  });
});
