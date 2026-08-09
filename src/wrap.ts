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
  /**
   * Emit a COMPOSE scaffold instead of a direct mount. Required when the
   * export is a namespace of parts rather than one component — see
   * `inspectExport`.
   */
  compose?: boolean;
}

export type ExportShape =
  | { kind: "component" }
  | { kind: "compound"; parts: string[] }
  | { kind: "missing" }
  | { kind: "unknown"; reason: string };

/**
 * Look at what the package actually exports before generating anything.
 * Headless libraries (Base UI, Radix, Ark) export a namespace OBJECT of
 * parts — `createElement(namespace)` throws at runtime, so a direct mount
 * is the wrong shape and we say so instead of emitting broken code.
 */
export async function inspectExport(pkg: string, exportName?: string): Promise<ExportShape> {
  let mod: Record<string, unknown>;
  try {
    mod = (await import(pkg)) as Record<string, unknown>;
  } catch (error) {
    return { kind: "unknown", reason: (error as Error).message };
  }
  const value = exportName ? mod[exportName] : (mod.default ?? mod);
  if (value === undefined) return { kind: "missing" };
  // React components are functions; forwardRef/memo are objects carrying $$typeof.
  if (typeof value === "function") return { kind: "component" };
  if (typeof value === "object" && value !== null) {
    if ("$$typeof" in value || "render" in value || "setup" in value) return { kind: "component" };
    const parts = Object.keys(value).filter((key) => {
      const part = (value as Record<string, unknown>)[key];
      return typeof part === "function" || (typeof part === "object" && part !== null && "$$typeof" in part);
    });
    if (parts.length) return { kind: "compound", parts };
  }
  return { kind: "unknown", reason: `export is ${typeof value}` };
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

const COMPOSE_TEMPLATE = (pkg: string, tag: string, name: string, parts: string[]) => `// GENERATED SCAFFOLD — this one is meant to be edited.
// ${JSON.stringify(pkg)} exports a NAMESPACE of parts, not a single
// component:
//   ${parts.join(", ")}
// That is what "headless" means — the library owns behavior, state and
// accessibility; the markup and the CSS are yours. Compose the parts
// below however your design calls for. Nothing about the arrangement
// here is prescribed; it is a starting point that renders.
import { createRoot, type Root } from "react-dom/client";
import { ${name} } from ${JSON.stringify(pkg)};

function Wrapped(props: Record<string, unknown>) {
  return (
    <${name}.Root {...props}>
      {/* compose the remaining parts: ${parts.filter((p) => p !== "Root").join(", ")} */}
    </${name}.Root>
  );
}

class WrappedElement extends HTMLElement {
  #root: Root | null = null;
  connectedCallback() {
    if (this.#root) return;
    this.#root = createRoot(this);
    this.#root.render(<Wrapped />);
  }
  disconnectedCallback() {
    this.#root?.unmount();
    this.#root = null;
  }
}

if (!customElements.get(${JSON.stringify(tag)})) customElements.define(${JSON.stringify(tag)}, WrappedElement);
`;

export async function wrapComponent(options: WrapOptions & { parts?: string[] }): Promise<string> {
  if (!options.tag.includes("-")) throw new Error(`tag "${options.tag}" must contain a dash`);
  if (options.compose) {
    const out = resolve(options.outFile);
    await mkdir(dirname(out), { recursive: true });
    await Bun.write(
      out,
      COMPOSE_TEMPLATE(options.pkg, options.tag, options.exportName ?? "Component", options.parts ?? []),
    );
    return out;
  }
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
