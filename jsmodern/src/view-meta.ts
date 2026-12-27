import { isOverrideColumnName, OverrideBindingError, parseOverrideInterpolation, validateOverrideUrl } from "./override-bindings";

export interface ViewMetaControl {
  readonly tagName: string;
  readonly wrapperClass: string;
  readonly wrapperStyle: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly taggedValues: Readonly<Record<string, string>>;
  readonly columns: readonly ViewMetaControl[];
  readonly layoutChildren: readonly ViewMetaControl[];
  readonly overrideLayout?: readonly ViewLayoutNode[];
}

export type ViewLayoutNode =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "control"; readonly control: ViewMetaControl }
  | { readonly kind: "repeat"; readonly column: string; readonly template: readonly ViewLayoutNode[] }
  | { readonly kind: "action"; readonly control?: ViewMetaControl; readonly error?: string; readonly template: readonly ViewLayoutNode[] }
  | {
      readonly kind: "element";
      readonly name: string;
      readonly svg: boolean;
      readonly actionButton?: boolean;
      readonly attributes: Readonly<Record<string, string>>;
      readonly children: readonly ViewLayoutNode[];
    };

export interface ViewDescription {
  readonly name: string;
  readonly hideSidebar: boolean;
  readonly hideMenubar: boolean;
  readonly vmColWidth: number;
  readonly vmColHeight: number;
  readonly rootClassName: string;
  readonly globalSettings: Readonly<Record<string, string>>;
  readonly viewTaggedValues: Readonly<Record<string, string>>;
  readonly styles: string;
  readonly controls: readonly ViewMetaControl[];
  readonly layoutMode: "Standard" | "Override";
  readonly overrideLayout?: readonly ViewLayoutNode[];
}

function readControls(parent: Element, override = false): ViewMetaControl[] {
  return readControlElements(Array.from(parent.children), override);
}

function readControlElements(elements: readonly Element[], override: boolean): ViewMetaControl[] {
  const controls: ViewMetaControl[] = [];
  for (const element of elements) {
    const tagName = element.tagName.toLowerCase();
    if (tagName.startsWith("tk-")) {
      const wrapper = !override || isGeneratedControlWrapper(element.parentElement)
        ? element.parentElement
        : null;
      const attributes: Record<string, string> = {};
      for (const attribute of Array.from(element.attributes)) {
        attributes[attribute.name] = attribute.value;
      }
      const spanWhenInGrid = wrapper?.getAttribute("ColSpanWhenInGrid");
      if (spanWhenInGrid) {
        attributes.ColSpanWhenInGrid = spanWhenInGrid;
      }
      const taggedValues: Record<string, string> = {};
      for (const taggedValuesElement of Array.from(element.children)
        .filter(child => child.localName === "taggedvalues")) {
        for (const taggedValue of Array.from(taggedValuesElement.children)
          .filter(child => child.localName === "taggedvalue")) {
          const tag = taggedValue.getAttribute("tag");
          const value = taggedValue.getAttribute("value");
          if (tag && value !== null) {
            taggedValues[tag] = value;
          }
        }
      }
      controls.push({
        tagName,
        wrapperClass: wrapper?.getAttribute("class") ?? "",
        wrapperStyle: wrapper?.getAttribute("style") ?? "",
        attributes,
        taggedValues,
        columns: readControls(element),
        layoutChildren: []
      });
    } else if (element.hasAttribute("IsPlacingContainer") || element.classList.contains("tk-placingcontainer")) {
      const attributes: Record<string, string> = {};
      for (const attribute of Array.from(element.attributes)) {
        attributes[attribute.name] = attribute.value;
      }
      const overrideLayout = override ? readOverrideLayout(element) : undefined;
      controls.push({
        tagName: "tk-layout-container",
        wrapperClass: element.getAttribute("class") ?? "",
        wrapperStyle: element.getAttribute("style") ?? "",
        attributes,
        taggedValues: {},
        columns: [],
        layoutChildren: overrideLayout ? layoutControls(overrideLayout) : readControls(element),
        overrideLayout
      });
    } else {
      controls.push(...readControls(element, override));
    }
  }
  return controls;
}

const htmlLayoutElements = new Set(
  "a abbr address article aside b bdi bdo blockquote br button caption code col colgroup dd del details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd li main mark nav ol p picture pre q s samp section small source span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr".split(" ")
);
const svgLayoutElements = new Set(
  "svg g path rect circle ellipse line polyline polygon text tspan defs symbol use title desc clipPath mask linearGradient radialGradient stop pattern marker".split(" ")
);

function layoutControls(nodes: readonly ViewLayoutNode[]): ViewMetaControl[] {
  return nodes.flatMap(node => node.kind === "control" ? [node.control]
    : node.kind === "element" ? layoutControls(node.children)
      : node.kind === "repeat" ? layoutControls(node.template)
        : node.kind === "action" ? [...(node.control ? [node.control] : []), ...layoutControls(node.template)] : []);
}

function isGeneratedControlWrapper(element: Element | null): boolean {
  return element !== null && element.classList.contains("tk-component")
    && !element.hasAttribute("data-repeat") && !element.hasAttribute("data-action")
    && element.children.length === 1 && element.firstElementChild?.localName.startsWith("tk-") === true
    && !Array.from(element.attributes).some(attribute => attribute.value.includes("${"))
    && Array.from(element.childNodes).every(child => child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim());
}

function readOverrideLayout(parent: Element): ViewLayoutNode[] {
  const result: ViewLayoutNode[] = [];
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      parseOverrideInterpolation(node.textContent ?? "");
      result.push({ kind: "text", text: node.textContent ?? "" });
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      continue;
    }
    const element = node as Element;
    if (element.localName === "tk-action-metadata" && parent.localName === "button" && parent.hasAttribute("data-action")) {
      continue;
    }
    const repeatColumn = element.getAttribute("data-repeat");
    const actionName = element.getAttribute("data-action");
    if (repeatColumn !== null && !isOverrideColumnName(repeatColumn)) {
      throw new OverrideBindingError(`Invalid data-repeat "${repeatColumn}". Use a bare collection column name.`);
    }
    if (actionName !== null && (element.localName !== "button" || !isOverrideColumnName(actionName))) {
      throw new OverrideBindingError(`Invalid data-action "${actionName}". Use a bare action column name on a button.`);
    }
    if (element.localName === "button" && (actionName === null
      || (element.hasAttribute("type") && element.getAttribute("type")?.toLowerCase() !== "button"))) {
      throw new OverrideBindingError("Override buttons require data-action and type=\"button\".");
    }
    if (actionName !== null && element.getAttribute("disabled")?.includes("${")) {
      throw new OverrideBindingError("Override action disabled state comes from the control, not an interpolated attribute.");
    }
    if (element.localName === "style") {
      if (repeatColumn !== null) {
        throw new OverrideBindingError("data-repeat is not supported on stylesheets.");
      }
      continue;
    }
    const isContainer = element.hasAttribute("IsPlacingContainer") || element.classList.contains("tk-placingcontainer");
    const wrappedControl = isGeneratedControlWrapper(element);
    if (element.localName.startsWith("tk-") || isContainer || wrappedControl) {
      if (actionName !== null) {
        throw new OverrideBindingError("data-action cannot be placed on a control or placing container.");
      }
      if (repeatColumn !== null) {
        throw new OverrideBindingError("data-repeat must be on an ordinary HTML or SVG element, not a control or placing container.");
      }
      const controls = wrappedControl && !isContainer
        ? readControls(element, true)
        : readControlElements([element], true);
      if (controls.length !== 1) {
        throw new TypeError(`Override layout control "${element.localName}" could not be resolved uniquely`);
      }
      result.push({ kind: "control", control: controls[0] });
      continue;
    }
    const svg = element.namespaceURI === "http://www.w3.org/2000/svg";
    if (!(svg ? svgLayoutElements : htmlLayoutElements).has(element.localName)) {
      throw new TypeError(`Unsupported override layout element "${element.localName}"`);
    }
    const attributes: Record<string, string> = {};
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name === "xmlns" || attribute.prefix === "xmlns") {
        continue;
      }
      if (/^on/i.test(attribute.name) || ["srcdoc", "is"].includes(attribute.name.toLowerCase())) {
        throw new TypeError(`Unsupported override layout attribute "${attribute.name}"`);
      }
      const parts = parseOverrideInterpolation(attribute.value);
      if (parts.every(part => typeof part === "string")) {
        validateOverrideUrl(attribute.name, attribute.value, svg);
      } else if (attribute.localName === "srcset") {
        throw new OverrideBindingError("Override bindings are not supported in srcset. Use src instead.");
      }
      attributes[attribute.name] = attribute.value;
    }
    const layoutElement: ViewLayoutNode = {
      kind: "element", name: element.localName, svg, actionButton: actionName !== null, attributes,
      children: readOverrideLayout(element)
    };
    let layoutNode: ViewLayoutNode = layoutElement;
    if (actionName !== null) {
      const metadata = Array.from(element.children).filter(child => child.localName === "tk-action-metadata");
      const controls = metadata.length === 1 ? readControls(metadata[0], true) : [];
      const control = controls.length === 1 && controls[0].tagName === "tk-button"
        && controls[0].attributes.BindInfoColumn === actionName ? controls[0] : undefined;
      const error = metadata.length === 1 ? metadata[0].getAttribute("error") : null;
      layoutNode = {
        kind: "action", control, template: [layoutElement],
        error: error ?? (!control ? `Action "${actionName}" has no matching button metadata.` : undefined)
      };
    }
    result.push(repeatColumn === null ? layoutNode : {
      kind: "repeat", column: repeatColumn, template: [layoutNode]
    });
  }
  return result;
}

export function parseViewDescription(xmlText: string, expectedViewName: string): ViewDescription {
  const document = new DOMParser().parseFromString(xmlText, "application/xml");
  if (document.querySelector("parsererror")) {
    throw new TypeError(`Turnkey returned invalid XML view metadata for ${expectedViewName}`);
  }

  const root = document.documentElement;
  if (root.localName !== "root" || root.getAttribute("name") !== expectedViewName) {
    throw new TypeError(`Turnkey returned unexpected view metadata for ${expectedViewName}`);
  }

  const viewModelSection = root.querySelector("#viewmodelSection");
  if (!viewModelSection) {
    throw new TypeError(`View metadata for ${expectedViewName} has no viewmodelSection`);
  }
  const layoutMode = viewModelSection.getAttribute("LayoutMode") ?? root.getAttribute("LayoutMode") ?? "Standard";
  if (layoutMode !== "Standard" && layoutMode !== "Override") {
    throw new TypeError(`Unsupported Turnkey layout mode "${layoutMode}"`);
  }
  const overrideLayout = layoutMode === "Override" ? readOverrideLayout(viewModelSection) : undefined;
  if (overrideLayout && Array.from(root.querySelectorAll("style")).some(style => style.textContent?.includes("${"))) {
    throw new OverrideBindingError("Override bindings are not supported inside style elements. Use class or style attributes.");
  }
  const readPositiveDimension = (primary: string, fallback?: string): number => {
    const rawValue = viewModelSection.getAttribute(primary)
      ?? (fallback ? viewModelSection.getAttribute(fallback) : null);
    const value = rawValue === null ? Number.NaN : Number(rawValue);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  return {
    name: expectedViewName,
    hideSidebar: root.getAttribute("HideSidebar")?.toLowerCase() === "true",
    hideMenubar: root.getAttribute("HideMenubar")?.toLowerCase() === "true",
    vmColWidth: overrideLayout ? 0 : readPositiveDimension("VMColWidth"),
    vmColHeight: overrideLayout ? 0 : readPositiveDimension("VMColHeight", "VMRowHeight"),
    rootClassName: overrideLayout ? "override-layout" : viewModelSection.getAttribute("class") ?? "",
    globalSettings: Object.fromEntries(
      Array.from(root.querySelectorAll(":scope > gs"))
        .map(setting => [setting.getAttribute("name") ?? "", setting.getAttribute("value") ?? ""])
    ),
    viewTaggedValues: Object.fromEntries(
      Array.from(root.querySelectorAll(":scope > tv"))
        .map(tv => [tv.getAttribute("name") ?? "", tv.getAttribute("value") ?? ""])
    ),
    styles: overrideLayout
      ? Array.from(root.querySelectorAll("style")).map(style => style.textContent ?? "").join("\n")
      : root.querySelector("style")?.textContent ?? "",
    controls: overrideLayout ? layoutControls(overrideLayout) : readControls(viewModelSection),
    layoutMode,
    overrideLayout
  };
}

