(function () {
  "use strict";

  function createConverter(TurndownService) {
    const converter = new TurndownService({
      headingStyle: "atx",
      codeBlockStyle: "fenced",
      bulletListMarker: "-",
    });

    converter.addRule("taskCheckbox", {
      filter(node) {
        return node.nodeName === "INPUT" && node.getAttribute("type") === "checkbox" &&
          ["LI", "P"].includes(node.parentNode?.nodeName);
      },
      replacement(_, node) {
        return node.hasAttribute("checked") ? "[x]" : "[ ]";
      },
    });

    converter.addRule("strikethrough", {
      filter: ["del", "s", "strike"],
      replacement(content) { return `~~${content}~~`; },
    });

    converter.addRule("gfmTable", {
      filter: "table",
      replacement(_, table) {
        const rows = Array.from(table.querySelectorAll("tr"));
        const header = Array.from(rows[0]?.children || []);
        if (!header.length || header.some((cell) => cell.nodeName !== "TH")) {
          return `\n\n${table.outerHTML}\n\n`;
        }
        const alignments = header.map((cell) => {
          const alignment = cell.getAttribute("align") || cell.style?.textAlign;
          return { left: ":---", center: ":---:", right: "---:" }[alignment] || "---";
        });
        const rowText = (cells) => `| ${cells.join(" | ")} |`;
        const body = rows.map((row) => rowText(Array.from(row.children, (cell) => (
          converter.turndown(cell.innerHTML).replace(/\|/g, "\\|").replace(/\n/g, " ")
        ))));
        body.splice(1, 0, rowText(alignments));
        return `\n\n${body.join("\n")}\n\n`;
      },
    });

    return converter;
  }

  function canEditRichText(source, marked) {
    const tokens = marked.lexer(source, { gfm: true });
    let supported = !Object.keys(tokens.links || {}).length;
    marked.walkTokens(tokens, (token) => {
      if (token.type === "html" || token.type === "def" ||
          (token.type === "code" && /\s/.test(token.lang || ""))) {
        supported = false;
      }
    });
    return supported;
  }

  function restoreMarkdown(original, initialHtml, currentHtml, converter) {
    return initialHtml === currentHtml ? original : converter.turndown(currentHtml).trim();
  }

  const editorMarkdown = { createConverter, restoreMarkdown, canEditRichText };
  if (typeof module !== "undefined") module.exports = editorMarkdown;
  else window.EditorMarkdown = editorMarkdown;
})();
