const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

describe("CSS modeline selection", () => {
  let grammar;

  beforeEach(async () => {
    const pkg = await lumine.packages.activatePackage("language-css");
    assert.equal(fs.realpathSync(pkg.path), path.resolve(__dirname, "../.."));
    grammar = lumine.grammars.grammarForScopeName("source.css");
  });

  it("selects extensionless files from Vim filetype, ft, and syntax modelines", () => {
    for (const key of ["filetype", "ft", "syntax"]) {
      const text = "// vim: set tabstop=4 set " + key + "=css:";
      assert.equal(lumine.grammars.selectGrammar("modeline", text).scopeName, "source.css");
    }
  });

  it("preserves token order and modelines on a later supplied prefix line", () => {
    assert.equal(grammar.firstLineRegex.test("vim: ft=css"), false);
    assert.equal(grammar.firstLineRegex.test("ft=css // vim: set tabstop=4"), false);
    assert.equal(grammar.firstLineRegex.test("preceding line\n// vim: set ft=css:"), true);
  });

  it("requires an exact CSS mode name in Vim and Emacs modelines", () => {
    assert.equal(
      lumine.grammars.selectGrammar("modeline", "-*- mode: css -*-").scopeName,
      "source.css",
    );
    for (const suffix of ["ish", "_extra", "-extra", "2", "/extra"]) {
      for (const source of [
        "// vim: set ft=css" + suffix + ":",
        "-*- mode: css" + suffix + " -*-",
      ]) {
        assert.equal(lumine.grammars.grammarMatchesPrefix(grammar, source), false, source);
        assert.notEqual(
          lumine.grammars.selectGrammar("modeline", source).scopeName,
          "source.css",
          source,
        );
      }
    }
  });

  it("recognizes exact aliases at LF and CRLF boundaries in a multiline prefix", () => {
    for (const newline of ["\n", "\r\n"]) {
      for (const alias of ["css"]) {
        for (const key of ["filetype", "ft", "syntax"]) {
          const modeline = "// vim: set " + key + "=" + alias;
          const source = modeline + newline + "content";
          assert.equal(
            lumine.grammars.selectGrammar("modeline", source).scopeName,
            "source.css",
            JSON.stringify(source),
          );
          for (const suffix of ["ish", "_extra", "-extra", "2", "/extra"]) {
            const invalid = modeline + suffix + newline + "content";
            assert.equal(
              lumine.grammars.grammarMatchesPrefix(grammar, invalid),
              false,
              JSON.stringify(invalid),
            );
            assert.notEqual(
              lumine.grammars.selectGrammar("modeline", invalid).scopeName,
              "source.css",
              JSON.stringify(invalid),
            );
          }
        }
      }
    }
  });

  it("keeps failed modelines from revisiting Vim and set tokens", () => {
    assert.ok(grammar.firstLineRegex.source.includes("(?:(?!vim\\b).)*vim\\b"));
    assert.ok(grammar.firstLineRegex.source.includes("(?:(?!\\bset\\b).)*\\bset\\b"));
    for (const text of ["vim " + " set ".repeat(16000) + "x", "vim ".repeat(16000) + "x"]) {
      assert.equal(grammar.firstLineRegex.test(text), false);
      assert.notEqual(lumine.grammars.selectGrammar("modeline", text).scopeName, "source.css");
    }
  });
});
