import assert from "node:assert/strict";
import { splitHtmlFences } from "../client/workbench/html-fence.ts";
import { sanitizeCss } from "../client/workbench/html-preview.ts";

function htmlFenceCases() {
  const multiple = [
    "before",
    "",
    "```html",
    "<div>A</div>",
    "```",
    "",
    "between",
    "",
    "```html",
    "<p>B</p>",
    "```",
    "",
    "after",
  ].join("\n");
  assert.deepEqual(splitHtmlFences(multiple), [
    { kind: "markdown", text: "before\n" },
    { kind: "html", source: "<div>A</div>" },
    { kind: "markdown", text: "\nbetween\n" },
    { kind: "html", source: "<p>B</p>" },
    { kind: "markdown", text: "\nafter" },
  ]);

  assert.deepEqual(splitHtmlFences("intro\r\n```html\r\n<div>crlf</div>\r\n```\r\noutro"), [
    { kind: "markdown", text: "intro" },
    { kind: "html", source: "<div>crlf</div>" },
    { kind: "markdown", text: "outro" },
  ]);

  assert.deepEqual(splitHtmlFences("   ```html\n<div>x</div>\n  ````   "), [
    { kind: "html", source: "<div>x</div>" },
  ]);

  assert.deepEqual(splitHtmlFences("````html\n```\nstill html\n````\n\n## after"), [
    { kind: "html", source: "```\nstill html" },
    { kind: "markdown", text: "\n## after" },
  ]);

  assert.deepEqual(splitHtmlFences("```html\n<div>x</div>\n```"), [
    { kind: "html", source: "<div>x</div>" },
  ]);

  const unclosed = "before\n```html\n<div>open</div>\n\n## after";
  assert.deepEqual(splitHtmlFences(unclosed), [{ kind: "markdown", text: unclosed }]);

  const mixedUnclosed = "```html\n<div>ok</div>\n```\n\ntext\n```html\n<div>open</div>\n\n## after";
  assert.deepEqual(splitHtmlFences(mixedUnclosed), [
    { kind: "html", source: "<div>ok</div>" },
    { kind: "markdown", text: "\ntext\n```html\n<div>open</div>\n\n## after" },
  ]);

  const nestedBackticks = [
    "````md",
    "```html",
    "<div>sample</div>",
    "```",
    "````",
    "",
    "```js",
    "const sample = 1;",
    "```",
    "",
  ].join("\n");
  const nestedBackticksDoc = `${nestedBackticks}\n\`\`\`html\n<div>real</div>\n\`\`\``;
  assert.deepEqual(splitHtmlFences(nestedBackticksDoc), [
    { kind: "markdown", text: nestedBackticks },
    { kind: "html", source: "<div>real</div>" },
  ]);

  const nestedTilde = "~~~md\n```html\n<div>sample</div>\n```\n~~~\n";
  const nestedTildeDoc = `${nestedTilde}\n\`\`\`html\n<div>real</div>\n\`\`\``;
  assert.deepEqual(splitHtmlFences(nestedTildeDoc), [
    { kind: "markdown", text: nestedTilde },
    { kind: "html", source: "<div>real</div>" },
  ]);

  const indented = "    ```html\n    <div>x</div>\n    ```";
  assert.deepEqual(splitHtmlFences(indented), [{ kind: "markdown", text: indented }]);

  const shortClose = "```html\n<div>x</div>\n``\n## tail";
  assert.deepEqual(splitHtmlFences(shortClose), [{ kind: "markdown", text: shortClose }]);

  const wrongChar = "```html\n<div>x</div>\n~~~\n## tail";
  assert.deepEqual(splitHtmlFences(wrongChar), [{ kind: "markdown", text: wrongChar }]);
}

function cssSanitizeCases() {
  const cases = [
    {
      name: "escaped url function",
      input: "background: \\75 rl(https://evil.example/a.png)",
      forbidden: [/url\s*\(/i, /evil\.example/i],
    },
    {
      name: "escaped @import",
      input: "@\\69 mport url(https://evil.example/a.css); color: red",
      forbidden: [/@import/i, /evil\.example/i],
    },
    {
      name: "escaped comment hiding url",
      input: "/* \\75 rl(https://evil.example/a.png) */ color: red",
      forbidden: [/url\s*\(/i, /evil\.example/i],
    },
    {
      name: "escaped expression",
      input: "width: \\65 xpression(alert(1))",
      forbidden: [/expression\s*\(/i],
    },
    {
      name: "escaped behavior",
      input: "\\62 ehavior: url(https://evil.example/a.htc)",
      forbidden: [/behavior\s*:/i, /url\s*\(/i],
    },
    {
      name: "escaped javascript url",
      input: "background: \\75 rl(\\6a avascript:alert(1))",
      forbidden: [/javascript\s*:/i, /url\s*\(/i],
    },
    {
      name: "escaped style breakout",
      input: "color: red; \\3c /style><script>alert(1)</script>",
      forbidden: [/<\/style/i],
    },
    {
      name: "double escaped backslash",
      input: "background: \\\\75 rl(https://evil.example/a.png)",
      forbidden: [/url\s*\(/i],
    },
  ];

  for (const item of cases) {
    const output = sanitizeCss(item.input);
    for (const pattern of item.forbidden) {
      assert.ok(!pattern.test(output), `${item.name}: unexpected ${pattern} in ${JSON.stringify(output)}`);
    }
  }

  assert.equal(sanitizeCss("color: \\72 ed"), "color: red");
  const doubleEscaped = sanitizeCss("background: \\\\75 rl(https://evil.example/a.png)");
  assert.ok(doubleEscaped.includes("\\5c 75 rl("), `double escaped backslash not re-encoded: ${doubleEscaped}`);
  assert.equal(sanitizeCss('content: "\\\\2014"'), 'content: "\\5c 2014"');
}

htmlFenceCases();
cssSanitizeCases();
console.log("html preview regression cases passed");
