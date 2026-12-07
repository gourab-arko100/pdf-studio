import fontkit from "@pdf-lib/fontkit";
import type { EditText } from "./model";

export function fontName(object: EditText) {
  if (object.family === "Script") return "GreatVibes-Regular";
  const style = object.bold ? object.italic ? "BoldItalic" : "Bold" : object.italic ? "Italic" : "Regular";
  return `Liberation${object.family}-${style}`;
}

const loaded = new Map<string, Promise<{ bytes: ArrayBuffer; font: ReturnType<typeof fontkit.create> }>>();

export function loadFont(name: string) {
  const existing = loaded.get(name);
  if (existing) return existing;
  const pending = fetch(`/studio-fonts/${name}.ttf`).then(async (response) => {
    if (!response.ok) throw new Error("The editing font could not load. Reload and try again.");
    const bytes = await response.arrayBuffer();
    return { bytes, font: fontkit.create(new Uint8Array(bytes)) };
  }).catch((error: unknown) => { loaded.delete(name); throw error; });
  loaded.set(name, pending);
  return pending;
}

export function layoutText(object: EditText, font: ReturnType<typeof fontkit.create>) {
  const lines: string[] = [];
  const measure = (text: string) => font.layout(text, { kern: false, liga: false }).glyphs
    .reduce((width, glyph) => width + glyph.advanceWidth, 0) * object.size / font.unitsPerEm;
  const content = object.text.normalize("NFC").replace(/\t/g, "    ");
  const supported = (text: string) => [...text].every((char) => {
    if (char === "\n") return true;
    const cp = char.codePointAt(0)!;
    // This pipeline supports simple left-to-right scripts without contextual shaping.
    return (cp < 0x0590 || cp >= 0x2000 && cp <= 0x27bf) &&
      !/\p{Mark}|\p{Control}|\p{Format}/u.test(char) && font.glyphForCodePoint(cp).id !== 0;
  });
  const missing = !supported(content);
  if (missing) return { missing, lines: [], height: object.size };
  for (const paragraph of content.split("\n")) {
    let line = "";
    for (const token of paragraph.split(/( +)/)) {
      if (!token) continue;
      if (line && measure(line + token) > object.width) {
        lines.push(line.trimEnd());
        line = "";
      }
      if (!line && !token.trim()) continue;
      if (measure(token) <= object.width) { line += token; continue; }
      for (const char of token) {
        if (line && measure(line + char) > object.width) { lines.push(line); line = ""; }
        line += char;
      }
    }
    lines.push(line.trimEnd());
  }
  const ascent = font.ascent / font.unitsPerEm * object.size;
  const height = Math.max(object.size, ascent - font.descent / font.unitsPerEm * object.size +
    Math.max(0, lines.length - 1) * object.size * object.lineHeight);
  return {
    missing, height,
    lines: lines.map((text, index) => {
      const width = measure(text);
      const x = object.align === "center" ? (object.width - width) / 2 : object.align === "right" ? object.width - width : 0;
      return { text, width, x, y: ascent + index * object.size * object.lineHeight };
    }),
  };
}

