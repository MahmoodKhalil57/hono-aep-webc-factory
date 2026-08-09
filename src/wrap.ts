// wrap — turn a component you DIDN'T write into a custom element.
// This is the point of the whole package: a no-build site should be able
// to reach the npm component ecosystem without adopting its framework.
//
// Generates a small wrapper source next to your other factory sources;
// you then build it like any other entry (or let `wrap --build` do both).
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export interface WrapOptions {
  engine: "react" | "vue";
  /** npm specifier as you'd import it: "react-select", "@scope/pkg/sub". */
  pkg: string;
  /** Custom element tag — must contain a dash. */
  tag: string;
  /** Named export to use; omit for the default export. */
  exportName?: string;
  /** Where the generated wrapper goes (relative to cwd). */
  outFile: string;
}

const REACT_TEMPLATE = (pkg: string, tag: string, importSpec: string) => `// GENERATED WRAPPER — safe to edit; re-running \`wrap\` overwrites it.
// Wraps the community component ${JSON.stringify(pkg)} as <${tag}>.
//
// Props:
//   • attributes become string props (kebab-case → camelCase); values that
//     parse as JSON are passed as JSON (so numbers/booleans/objects work)
//   • rich values (functions, class instances) go through the element's
//     \`.props\` property:  document.querySelector("${tag}").props = { onChange }
import { createRoot, type Root } from "react-dom/client";
import { createElement } from "react";
${importSpec}

const camel = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const coerce = (value: string) => {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

class WrappedElement extends HTMLElement {
  #root: Root | null = null;
  #props: Record<string, unknown> = {};

  static get observedAttributes() {
    return [];
  }

  set props(value: Record<string, unknown>) {
    this.#props = value ?? {};
    this.#render();
  }
  get props() {
    return this.#props;
  }

  connectedCallback() {
    if (!this.#root) this.#root = createRoot(this);
    this.#render();
  }
  disconnectedCallback() {
    this.#root?.unmount();
    this.#root = null;
  }
  #render() {
    if (!this.#root) return;
    const fromAttrs = Object.fromEntries([...this.attributes].map((a) => [camel(a.name), coerce(a.value)]));
    this.#root.render(createElement(Component as never, { ...fromAttrs, ...this.#props }));
  }
}

if (!customElements.get(${JSON.stringify(tag)})) customElements.define(${JSON.stringify(tag)}, WrappedElement);
`;

const VUE_TEMPLATE = (pkg: string, tag: string, importSpec: string) => `// GENERATED WRAPPER — safe to edit; re-running \`wrap\` overwrites it.
// Wraps the community component ${JSON.stringify(pkg)} as <${tag}>.
// Vue can turn a component definition into a custom element natively, so
// this wrapper is barely more than the call itself.
import { defineCustomElement } from "vue";
${importSpec}

if (!customElements.get(${JSON.stringify(tag)})) {
  customElements.define(${JSON.stringify(tag)}, defineCustomElement(Component, { shadowRoot: false }));
}
`;

export async function wrapComponent(options: WrapOptions): Promise<string> {
  if (!options.tag.includes("-")) throw new Error(`tag "${options.tag}" must contain a dash`);
  const importSpec = options.exportName
    ? `import { ${options.exportName} as Component } from ${JSON.stringify(options.pkg)};`
    : `import Component from ${JSON.stringify(options.pkg)};`;
  const template = options.engine === "vue" ? VUE_TEMPLATE : REACT_TEMPLATE;
  const out = resolve(options.outFile);
  await mkdir(dirname(out), { recursive: true });
  await Bun.write(out, template(options.pkg, options.tag, importSpec));
  return out;
}

/** Is the package importable from here? Wrapping bundles it, so it must be installed. */
export async function isInstalled(pkg: string, cwd: string): Promise<boolean> {
  const root = pkg.startsWith("@") ? pkg.split("/").slice(0, 2).join("/") : pkg.split("/")[0];
  return await Bun.file(join(cwd, "node_modules", root, "package.json")).exists();
}
