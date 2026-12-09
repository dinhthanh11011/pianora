/**
 * Minimal well-formed XML reader for MusicXML (no DOM, so it runs in tests and workers).
 * Keeps elements, attributes and text; skips comments, processing instructions and DOCTYPE.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** Direct text content (entities decoded, untrimmed). */
  text: string;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

const ATTR = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

export function parseXml(src: string): XmlElement {
  const root: XmlElement = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  let i = 0;
  const fail = (msg: string): never => {
    throw new Error(`XML: ${msg} at ${i}`);
  };
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    const top = stack[stack.length - 1];
    if (lt < 0) {
      top.text += decode(src.slice(i));
      break;
    }
    if (lt > i) top.text += decode(src.slice(i, lt));
    i = lt;
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      i = end < 0 ? fail("unclosed comment") : end + 3;
    } else if (src.startsWith("<![CDATA[", i)) {
      const end = src.indexOf("]]>", i + 9);
      if (end < 0) fail("unclosed CDATA");
      top.text += src.slice(i + 9, end);
      i = end + 3;
    } else if (src.startsWith("<?", i)) {
      const end = src.indexOf("?>", i + 2);
      i = end < 0 ? fail("unclosed instruction") : end + 2;
    } else if (src.startsWith("<!", i)) {
      // DOCTYPE, possibly with an internal [ ... ] subset.
      let depth = 0, j = i + 2;
      for (; j < src.length; j++) {
        if (src[j] === "[") depth++;
        else if (src[j] === "]") depth--;
        else if (src[j] === ">" && depth <= 0) break;
      }
      i = j + 1;
    } else if (src[i + 1] === "/") {
      const end = src.indexOf(">", i);
      if (end < 0) fail("unclosed end tag");
      const name = src.slice(i + 2, end).trim();
      if (stack.length < 2 || top.name !== name) fail(`unexpected </${name}>`);
      stack.pop();
      i = end + 1;
    } else {
      // Start tag: find the closing '>' outside quoted attribute values.
      let j = i + 1, quote = "";
      for (; j < src.length; j++) {
        const c = src[j];
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      if (j >= src.length) fail("unclosed start tag");
      const selfClosing = src[j - 1] === "/";
      const body = src.slice(i + 1, selfClosing ? j - 1 : j);
      const name = body.match(/^[^\s/>]+/)?.[0] ?? fail("missing tag name");
      const el: XmlElement = { name, attrs: {}, children: [], text: "" };
      for (const m of body.slice(name.length).matchAll(ATTR)) el.attrs[m[1]] = decode(m[3] ?? m[4] ?? "");
      top.children.push(el);
      if (!selfClosing) stack.push(el);
      i = j + 1;
    }
  }
  if (stack.length > 1) fail(`unclosed <${stack[stack.length - 1].name}>`);
  const doc = root.children[0];
  return doc ?? fail("no root element");
}

export const child = (el: XmlElement | undefined, name: string) => el?.children.find((c) => c.name === name);
export const childrenOf = (el: XmlElement | undefined, name: string) => el?.children.filter((c) => c.name === name) ?? [];
/** Trimmed text of the first descendant along `path`, e.g. textAt(note, "pitch", "step"). */
export function textAt(el: XmlElement | undefined, ...path: string[]): string | undefined {
  let cur = el;
  for (const p of path) cur = child(cur, p);
  return cur?.text.trim();
}
