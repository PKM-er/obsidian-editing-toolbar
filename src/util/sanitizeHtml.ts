// 白名单过滤：图标等 HTML 可能来自导入的配置，按不可信内容处理。
// Allowlist sanitizer: icon markup can come from an imported configuration.

const ALLOWED_TAGS = new Set([
  // HTML used by the built-in templates and translations
  "a", "b", "br", "center", "code", "div", "em", "font", "i", "mark", "p", "small", "span",
  "strong", "sub", "sup", "table", "tbody", "td", "th", "thead", "tr", "u",
  // SVG shapes and paint servers used by icons
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "defs",
  "lineargradient", "radialgradient", "stop", "clippath", "mask", "symbol", "use", "title",
  "desc", "text", "tspan",
]);

const ALLOWED_ATTRIBUTES = new Set([
  "align", "class", "color", "colspan", "cx", "cy", "d", "dx", "dy", "enable-background", "face",
  "fill", "fill-opacity", "fill-rule", "clip-path", "clip-rule", "clippathunits", "focusable",
  "font-family", "font-size", "font-weight", "gradienttransform", "gradientunits", "height",
  "href", "id", "mask", "offset", "opacity", "points", "preserveaspectratio", "r", "rel",
  "role", "rowspan", "rx", "ry", "size", "stop-color", "stop-opacity", "stroke",
  "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "stroke-opacity", "stroke-width", "style", "target", "text-anchor",
  "transform", "version", "viewbox", "width", "x", "x1", "x2", "xlink:href", "xml:space",
  "xmlns", "xmlns:xlink", "y", "y1", "y2",
]);

function isSafeAttribute(tag: string, name: string, value: string): boolean {
  if (!ALLOWED_ATTRIBUTES.has(name) && !name.startsWith("aria-") && !name.startsWith("data-")) {
    return false;
  }

  if (name === "href" || name === "xlink:href") {
    // Only links may leave the document; everything else is limited to local references.
    return tag === "a" ? /^(https:|obsidian:|#)/i.test(value.trim()) : value.trim().startsWith("#");
  }

  // Block CSS that loads remote resources. Backslashes are rejected because CSS escapes hide url().
  if (name === "style" && /\\|@import|image-set/i.test(value)) {
    return false;
  }
  return !/url\((?!\s*['"]?#)/i.test(value);
}

function sanitizeElement(element: Element): void {
  const tag = element.localName.toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) {
    element.remove();
    return;
  }

  for (const attribute of Array.from(element.attributes)) {
    if (!isSafeAttribute(tag, attribute.name.toLowerCase(), attribute.value)) {
      element.removeAttributeNode(attribute);
    }
  }

  for (const child of Array.from(element.children)) {
    sanitizeElement(child);
  }
}

/**
 * Parse HTML in an inert document and return only allowlisted nodes,
 * so nothing runs or loads when they are attached to the live DOM.
 */
export function sanitizeHtml(html: string): Node[] {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  for (const child of Array.from(body.children)) {
    sanitizeElement(child);
  }
  return Array.from(body.childNodes);
}
