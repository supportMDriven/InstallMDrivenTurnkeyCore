import { html, svg, TemplateResult } from "lit";
import { ViewLayoutNode, ViewMetaControl } from "./view-meta";
import {
  OverrideBindingError, OverrideInterpolationPart, parseOverrideInterpolation, validateOverrideUrl
} from "./override-bindings";

const voidElements = new Set(["br", "col", "hr", "img", "source", "wbr"]);
type RenderControl = (control: ViewMetaControl) => unknown;
type ReadColumn = (column: string) => string;
type RenderRepeat = (column: string, template: readonly ViewLayoutNode[]) => unknown;
type RenderAction = (control: ViewMetaControl | undefined, error: string | undefined, template: readonly ViewLayoutNode[]) => unknown;
export interface OverrideActionBinding {
  readonly disabled: boolean;
  readonly onClick: (event: MouseEvent) => void;
}
interface CompiledLayout {
  readonly strings: TemplateStringsArray;
  readonly values: readonly ((
    renderControl: RenderControl, readColumn: ReadColumn, renderRepeat: RenderRepeat,
    renderAction: RenderAction, actionBinding?: OverrideActionBinding
  ) => unknown)[];
}
const compiledLayouts = new WeakMap<readonly ViewLayoutNode[], CompiledLayout>();

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function interpolate(parts: readonly OverrideInterpolationPart[], readColumn: ReadColumn): string {
  return parts.map(part => typeof part === "string" ? part : readColumn(part.column)).join("");
}

function compileLayout(nodes: readonly ViewLayoutNode[]): CompiledLayout {
  const strings = [""];
  const values: CompiledLayout["values"][number][] = [];
  const append = (markup: string) => { strings[strings.length - 1] += markup; };
  const bind = (value: CompiledLayout["values"][number]) => {
    values.push(value);
    strings.push("");
  };
  const visit = (children: readonly ViewLayoutNode[]) => {
    for (const node of children) {
      if (node.kind === "text") {
        const parts = parseOverrideInterpolation(node.text);
        bind((_renderControl, readColumn) => interpolate(parts, readColumn));
      } else if (node.kind === "control") {
        bind(renderControl => renderControl(node.control));
      } else if (node.kind === "repeat") {
        bind((_renderControl, _readColumn, renderRepeat) => renderRepeat(node.column, node.template));
      } else if (node.kind === "action") {
        bind((_renderControl, _readColumn, _renderRepeat, renderAction) =>
          renderAction(node.control, node.error, node.template));
      } else {
        append(`<${node.name}`);
        for (const [name, value] of Object.entries(node.attributes)) {
          if (node.actionButton && ["type", "disabled"].includes(name.toLowerCase())) {
            continue;
          }
          const parts = parseOverrideInterpolation(value);
          append(` ${name}="`);
          if (parts.some(part => typeof part !== "string")) {
            bind((_renderControl, readColumn) => {
              const resolved = interpolate(parts, readColumn);
              validateOverrideUrl(name, resolved, node.svg);
              return resolved;
            });
          } else {
            append(escapeAttribute(value));
          }
          append('"');
        }
        if (node.actionButton) {
          append(' type="button" ?disabled=');
          bind((_renderControl, _readColumn, _renderRepeat, _renderAction, actionBinding) =>
            node.attributes.disabled !== undefined || !actionBinding || actionBinding.disabled);
          append(" @click=");
          bind((_renderControl, _readColumn, _renderRepeat, _renderAction, actionBinding) =>
            actionBinding?.onClick);
        }
        append(">");
        if (node.svg || !voidElements.has(node.name)) {
          visit(node.children);
          append(`</${node.name}>`);
        }
      }
    }
  };
  visit(nodes);
  // Only validated layout structure enters the template strings; bound values
  // remain separate Lit expressions. Reuse the strings to preserve DOM identity.
  return { strings: Object.assign(strings, { raw: strings.slice() }), values };
}

export function renderOverrideLayout(
  nodes: readonly ViewLayoutNode[],
  renderControl: RenderControl,
  readColumn: ReadColumn = column => {
    throw new OverrideBindingError(`Override binding "\${${column}}" has no current object.`);
  },
  renderRepeat: RenderRepeat = column => {
    throw new OverrideBindingError(`Override list "${column}" has no current object.`);
  },
  svgRoot = false,
  renderAction: RenderAction = (_control, error) => {
    throw new OverrideBindingError(error ?? "Override action has no execution context.");
  },
  actionBinding?: OverrideActionBinding
): TemplateResult {
  let compiled = compiledLayouts.get(nodes);
  if (!compiled) {
    compiled = compileLayout(nodes);
    compiledLayouts.set(nodes, compiled);
  }
  try {
    const values = compiled.values.map(value => value(renderControl, readColumn, renderRepeat, renderAction, actionBinding));
    return svgRoot ? svg(compiled.strings, ...values) : html(compiled.strings, ...values);
  } catch (error) {
    if (!(error instanceof OverrideBindingError)) {
      throw error;
    }
    return html`<div class="status error" role="alert">${error.message}</div>`;
  }
}
