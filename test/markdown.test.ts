import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../web/src/markdown.js";

describe("Web-Markdown", () => {
  it("verhindert HTML-Injection aus Modellantworten", () => {
    const html = renderMarkdown('<img src=x onerror="alert(1)"> **fett** [Link](javascript:alert(1))');
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("<strong>fett</strong>");
    expect(html).not.toContain('href="javascript');
  });
  it("rendert Listen und sichere Links", () => {
    const html = renderMarkdown("- a\n- [Doc](https://x.sharepoint.com/a)");
    expect(html).toContain("<ul><li>a</li>");
    expect(html).toContain('href="https://x.sharepoint.com/a"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
});
