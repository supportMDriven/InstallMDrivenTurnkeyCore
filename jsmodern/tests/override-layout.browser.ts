import { html, render } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { renderOverrideLayout } from "../src/override-layout";
import { parseViewDescription, ViewDescription, ViewMetaControl } from "../src/view-meta";
import { ViewState, VmObject } from "../core/view-state";
import { readOverrideColumn } from "../src/override-bindings";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export function runOverrideLayoutTests(
  listRenderer?: (control: ViewMetaControl, rows: readonly { id: string; value: string }[]) => unknown
): string[] {
  const passed: string[] = [];
  const field = '<tk-textfield id="Example.Name" BindInfoNesting="Example" BindInfoColumn="Name"/>';
  const metadata = (body: string, rootAttributes = "", sectionAttributes = "") =>
    `<root name="Example" ${rootAttributes}><div id="viewmodelSection" ${sectionAttributes}>${body}</div></root>`;

  const standard = parseViewDescription(metadata(
    `<div class="original-wrapper" style="grid-area:1/2">${field}</div>`,
    "", 'class="CSSGridRendering" VMColWidth="150" VMColHeight="30"'
  ), "Example");
  assert(standard.layoutMode === "Standard" && !standard.overrideLayout, "Standard layout changed mode");
  assert(standard.vmColWidth === 150 && standard.vmColHeight === 30, "Standard dimensions changed");
  assert(standard.controls[0].wrapperStyle === "grid-area:1/2"
    && standard.controls[0].wrapperClass === "original-wrapper", "Standard wrapper was lost");
  passed.push("Standard metadata retains its layout, dimensions and wrappers");

  const description = parseViewDescription(metadata(
    `<style>.card { color: pink; }</style><article class="card">
      <h2>Before &amp; after</h2>
      <div class="tk-component Example_Name">${field}</div>
      <p title="A &quot;quote&quot;">&lt;img src=x&gt;<br/>Next</p>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><g><circle cx="10" cy="10" r="8"/></g></svg>
    </article><style>.card p { margin: 0; }</style>`,
    'LayoutMode="Override"', 'class="CSSGridRendering" VMColWidth="150"'
  ), "Example");
  assert(description.overrideLayout && description.rootClassName === "override-layout"
    && description.vmColWidth === 0, "Override inherited original page placement");
  assert(description.controls.length === 1 && description.styles.includes(".card p"),
    "Override control inventory or multiple styles were lost");
  const host = document.createElement("div");
  let value = "first";
  const update = () => render(renderOverrideLayout(description.overrideLayout!, control =>
    html`<input id=${control.attributes.id} .value=${value}>`
  ), host);
  update();
  const input = host.querySelector("input");
  assert(input && host.querySelector("article > input") === input, "Control was not placed directly in the AI layout");
  assert(host.querySelector("h2")?.textContent === "Before & after", "Layout text was lost");
  assert(host.querySelector("p")?.getAttribute("title") === 'A "quote"'
    && !host.querySelector("img") && !!host.querySelector("br"), "Text/attribute escaping or void element rendering failed");
  assert(host.querySelector("circle")?.namespaceURI === "http://www.w3.org/2000/svg"
    && host.querySelector("svg")?.getAttribute("viewBox") === "0 0 20 20", "SVG namespace or attribute casing was lost");
  value = "second";
  update();
  assert(host.querySelector("input") === input && input.value === "second", "Data update recreated the control");
  passed.push("Override keeps HTML, SVG, escaped text and a stable live control slot");

  const grid = parseViewDescription(metadata(
    `<tk-data-grid id="Example.Rows" BindInfoNesting="Example" BindInfoColumn="Rows">
      <columns><column ColSpanWhenInGrid="2">${field}</column></columns>
    </tk-data-grid>`, "", 'LayoutMode="Override"'
  ), "Example").controls[0];
  assert(grid.columns.length === 1 && grid.columns[0].attributes.ColSpanWhenInGrid === "2",
    "Override lost grid column metadata");
  passed.push("Grid columns remain owned by the grid renderer");

  const list = parseViewDescription(metadata(
    `<div IsPlacingContainer="True" IsListView="True"
      PlacingContainerListViewRootVMClass="Example" PlacingContainerListViewRootVMColumn="Rows">
      <article class="row-card"><h3>\${Name}</h3>${field}</article>
    </div>`, "", 'LayoutMode="Override"'
  ), "Example").controls[0];
  assert(list.overrideLayout && list.layoutChildren.length === 1, "List item layout or control inventory was lost");
  let rows = [{ id: "one", value: "A" }, { id: "two", value: "B" }];
  const updateRows = () => render(listRenderer ? listRenderer(list, rows)
    : html`${repeat(rows, row => row.id, row =>
      renderOverrideLayout(list.overrideLayout!, () => html`<input .value=${row.value}>`, () => row.value)
    )}`, host);
  updateRows();
  const second = host.querySelectorAll("input")[1];
  assert(host.querySelectorAll(".row-card").length === 2, "List item design was not repeated");
  assert(host.querySelector("input")?.value === "A" && second?.value === "B", "List controls used the wrong row context");
  assert(Array.from(host.querySelectorAll("h3"), heading => heading.textContent).join(",") === "A,B",
    "List interpolations used the wrong row context");
  rows = [{ id: "two", value: "updated" }];
  updateRows();
  assert(host.querySelectorAll(".row-card").length === 1
    && host.querySelector("input") === second
    && host.querySelector("input")?.value === "updated", "List updates lost row identity");
  passed.push("Repeated item layouts retain row identity through updates/removals");
  rows = [];
  updateRows();
  assert(host.textContent?.trim() === "" && !host.querySelector("input"),
    "An empty list should display no rows or placeholder text");
  passed.push("Empty lists display no placeholder text");

  const interpolated = parseViewDescription(metadata(
    '<article class="tk-component card ${CardClass}" title="Count: ${Count}; ${Enabled}">'
    + '<h2>Hello ${Name}</h2><p>${Empty}</p>'
    + '<svg xmlns="http://www.w3.org/2000/svg"><text>${Name}</text><circle r="${Count}"/></svg>'
    + field + '</article>', "", 'LayoutMode="Override"'
  ), "Example");
  assert(interpolated.overrideLayout, "Interpolated layout was not parsed");
  let object: VmObject = {
    vmClassId: "root;Example", id: "root", className: "Example",
    attributes: { CardClass: "pink", Count: 0, Enabled: false, Name: '<img src=x onerror="bad">', Empty: null }
  };
  const updateBindings = () => render(renderOverrideLayout(interpolated.overrideLayout!, () =>
    html`<input value="keep editing">`, column => readOverrideColumn(object, column)), host);
  updateBindings();
  const article = host.querySelector("article");
  const boundInput = host.querySelector("input");
  assert(boundInput, "Bound layout input was not rendered");
  boundInput.value = "still typing";
  boundInput.setSelectionRange(3, 5);
  assert(article?.className === "tk-component card pink" && article.title === "Count: 0; false",
    "Class, mixed text, zero or false interpolation failed");
  assert(host.querySelector("h2")?.textContent === `Hello ${object.attributes.Name}` && !host.querySelector("img"),
    "Bound text was interpreted as HTML");
  assert(host.querySelector("p")?.textContent === "" && host.querySelector("circle")?.getAttribute("r") === "0",
    "Null or SVG attribute interpolation failed");
  object = { ...object, attributes: { ...object.attributes, CardClass: "blue", Name: "updated" } };
  updateBindings();
  assert(host.querySelector("article") === article && host.querySelector("input") === boundInput,
    "Changing an interpolated attribute recreated the layout or input");
  assert(boundInput.value === "still typing" && boundInput.selectionStart === 3 && boundInput.selectionEnd === 5,
    "Changing an interpolated attribute disturbed editing state");
  assert(article?.getAttribute("class") === "tk-component card blue" && host.querySelector("h2")?.textContent === "Hello updated",
    "Interpolations did not update or retained old classes");
  assert(host.querySelector("svg text")?.textContent === "updated", "SVG text did not update");
  object = { ...object, attributes: { ...object.attributes, CardClass: null } };
  updateBindings();
  assert(!article?.classList.contains("blue") && article?.classList.contains("card"),
    "Null class did not clear the dynamic class while preserving static classes");
  passed.push("Text and attributes interpolate scalars safely without recreating controls");

  const missing = parseViewDescription(metadata('<p>${RootOnly}</p>', "", 'LayoutMode="Override"'), "Example");
  const designState = new ViewState("$null$;Index");
  const updateDesign = () => render(renderOverrideLayout(missing.overrideLayout!, () => "",
    column => readOverrideColumn(designState.root, column)), host);
  updateDesign();
  const designParagraph = host.querySelector("p");
  assert(designParagraph?.textContent === "" && !host.querySelector('[role="alert"]'),
    "Missing values on a design-time null object should render empty");
  designState.setAttributeLocally(designState.rootId, "RootOnly", "Design preview");
  updateDesign();
  assert(host.querySelector("p") === designParagraph && host.querySelector("p")?.textContent === "Design preview",
    "Populated null-object values should render without recreating the layout");
  designState.setAttributeLocally(designState.rootId, "RootOnly", null);
  updateDesign();
  assert(host.querySelector("p")?.textContent === "" && !host.querySelector('[role="alert"]'),
    "Explicit null values should render empty");
  passed.push("Design-time null objects render empty missing values and retain populated values");
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(" ")); };
  try {
    const row: VmObject = { vmClassId: "row;Example", id: "row", className: "Example", attributes: {} };
    const updateMissing = () => render(renderOverrideLayout(missing.overrideLayout!, () => "",
      column => readOverrideColumn(row, column)), host);
    updateMissing();
    updateMissing();
    assert(host.querySelector("p")?.textContent === "" && !host.querySelector('[role="alert"]'),
      "Missing row values should render empty");
    assert(warnings.length === 1 && warnings[0].includes("RootOnly") && warnings[0].includes("row;Example"),
      "Missing row values should warn once with their context");
  } finally {
    console.warn = originalWarn;
  }
  render(renderOverrideLayout(missing.overrideLayout!, () => "", column => readOverrideColumn(undefined, column)), host);
  assert(host.querySelector('[role="alert"]')?.textContent?.includes("current object"),
    "Missing binding context should still report an error");
  const link = parseViewDescription(metadata('<a href="${Link}">Link</a>', "", 'LayoutMode="Override"'), "Example");
  render(renderOverrideLayout(link.overrideLayout!, () => "", () => "javascript:alert(1)"), host);
  assert(!host.querySelector("a") && host.querySelector('[role="alert"]'),
    "Bound URL bypassed URL validation");
  passed.push("Missing values render empty with a warning; missing context and unsafe URLs report errors");

  const custom = parseViewDescription(metadata(
    `<section>${field.replace("/>", '><taggedvalues><taggedvalue tag="LitComponent" value="MyWidget"/></taggedvalues></tk-textfield>')}</section>`,
    "", 'LayoutMode="Override"'
  ), "Example").controls[0];
  assert(custom.taggedValues.LitComponent === "MyWidget", "Custom control reference was lost");
  passed.push("Custom control metadata survives override parsing");

  for (const [body, mode] of [
    ["<script>alert(1)</script>", "Override"],
    ['<div onclick="alert(1)"/>', "Override"],
    ['<a href="javascript:alert(1)">bad</a>', "Override"],
    ['<p>${Name.toUpperCase()}</p>', "Override"],
    ['<p>${Name</p>', "Override"],
    ['<div class="${Name + Other}"/>', "Override"],
    ['<div data-repeat="Rows.Children"/>', "Override"],
    ['<div data-repeat="${Rows}"/>', "Override"],
    ['<tk-textfield data-repeat="Rows"/>', "Override"],
    ['<button data-action="Go()" type="button">Go</button>', "Override"],
    ['<button data-action="Go" type="submit">Go</button>', "Override"],
    ['<button data-action="Go" disabled="${Enabled}">Go</button>', "Override"],
    ['<div data-action="Go"/>', "Override"],
    ['<button onclick="bad()">Go</button>', "Override"],
    ["<div/>", "Unknown"]
  ]) {
    let error: unknown;
    try {
      parseViewDescription(metadata(body, "", `LayoutMode="${mode}"`), "Example");
    } catch (caught) {
      error = caught;
    }
    assert(error instanceof TypeError, `Unsupported layout was accepted: ${body}`);
  }
  passed.push("Unsupported layout modes, active markup and unsafe links report errors");
  render(null, host);
  return passed;
}

export function runOverrideContextTests(
  renderContent: (description: ViewDescription, state: ViewState) => unknown
): string[] {
  const host = document.createElement("div");
  const state = new ViewState("root;Example");
  let message = 0;
  const attribute = (id: string, name: string, value: string) => ({
    CType: "ServerUpdateCommand_UpdateAttribute", MNo: ++message,
    VMClassId: id, Attribute: name, Value: value, DataType: "String"
  });
  const collection = (id: string, name: string, values: string[]) => ({
    CType: "ServerUpdateCommand_UpdateCollection", MNo: ++message,
    VMClassId: id, Attribute: name, UpdateType: "Add", NewValues: values,
    OldValues: null, NewValuesStartIndex: 0, OldValuesStartIndex: -1
  });
  const description = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<article class="card ${CardClass}"><span>${Name}</span>'
    + '<tk-textfield id="Example.Name" BindInfoNesting="Example" BindInfoColumn="Name"/>'
    + '</article></div></root>', "Example");
  state.applyServerCommands([
    attribute(state.rootId, "Name", "Root"),
    attribute(state.rootId, "CardClass", "pink")
  ]);
  const update = () => render(renderContent(description, state), host);
  const unsubscribe = state.subscribe(update);
  try {
    update();
    const article = host.querySelector("article");
    const input = host.querySelector("input");
    assert(article?.classList.contains("pink") && input?.value === "Root",
      "Page renderer did not use root context for bindings and controls");
    state.applyServerCommands([attribute(state.rootId, "CardClass", "blue")]);
    assert(host.querySelector("article") === article && host.querySelector("input") === input
      && article?.classList.contains("blue") && !article.classList.contains("pink"),
    "Streamed class update recreated page content or failed to update");
  } finally {
    unsubscribe();
  }

  const nested = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<div IsPlacingContainer="outer" IsListView="True" PlacingContainerListViewRootVMClass="Example" PlacingContainerListViewRootVMColumn="Rows">'
    + '<article class="outer"><span>${Name}</span>'
    + '<div IsPlacingContainer="inner" IsListView="True" PlacingContainerListViewRootVMClass="Row" PlacingContainerListViewRootVMColumn="Children">'
    + '<p class="inner">${Name}</p></div></article></div></div></root>', "Example");
  state.applyServerCommands([
    collection(state.rootId, "Rows", ["one;Row", "two;Row"]),
    attribute("one;Row", "Name", "Outer one"), attribute("two;Row", "Name", "Outer two"),
    collection("one;Row", "Children", ["a;Child"]), collection("two;Row", "Children", ["b;Child"]),
    attribute("a;Child", "Name", "Inner A"), attribute("b;Child", "Name", "Inner B")
  ]);
  render(renderContent(nested, state), host);
  assert(Array.from(host.querySelectorAll(".outer > span"), span => span.textContent).join(",")
    === "Outer one,Outer two", "Outer rows used root/current-selection context");
  assert(Array.from(host.querySelectorAll(".inner"), span => span.textContent).join(",")
    === "Inner A,Inner B", "Nested rows did not use their own collection and innermost context");

  const repeated = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<ul><li data-repeat="Rows" class="card ${Name}"><span>${Name}</span>'
    + '<tk-textfield id="Row.Name" BindInfoNesting="Row" BindInfoColumn="Name"/>'
    + '<ol><li data-repeat="Children">${Name}</li></ol></li></ul>'
    + '<svg xmlns="http://www.w3.org/2000/svg"><g data-repeat="Rows"><text>${Name}</text></g></svg>'
    + '<table><tbody><tr data-repeat="Rows"><td>${Name}</td></tr></tbody></table>'
    + '<div class="tk-component" data-repeat="Rows"><tk-textfield id="Row.Name" BindInfoNesting="Row" BindInfoColumn="Name"/></div>'
    + '</div></root>', "Example");
  assert(repeated.controls.length === 2, "Controls inside repeated layouts were not discovered");
  const updateRepeat = () => render(renderContent(repeated, state), host);
  updateRepeat();
  const firstRow = host.querySelector("ul > li");
  const firstInput = firstRow?.querySelector("input");
  const secondRow = host.querySelectorAll("ul > li")[1];
  assert(firstInput && firstInput.value === "Outer one" && secondRow?.querySelector("input")?.value === "Outer two",
    "Repeated controls did not use their own row context");
  assert(Array.from(host.querySelectorAll("ul > li > span"), span => span.textContent).join(",") === "Outer one,Outer two"
    && Array.from(host.querySelectorAll("ol > li"), item => item.textContent).join(",") === "Inner A,Inner B",
  "Repeated or nested row bindings used the wrong context");
  assert(host.querySelector("svg > g")?.namespaceURI === "http://www.w3.org/2000/svg"
    && host.querySelector("svg > g > text")?.namespaceURI === "http://www.w3.org/2000/svg",
  "Repeated SVG elements lost their namespace");
  assert(host.querySelectorAll("table > tbody > tr").length === 2
    && host.querySelector("table > tbody > tr > td")?.textContent === "Outer one"
    && host.querySelectorAll("div.tk-component[data-repeat] input").length === 2,
  "Repeated table rows or component-like wrappers did not retain their elements and controls");
  firstInput.value = "editing";
  firstInput.setSelectionRange(1, 3);
  state.applyServerCommands([
    attribute("two;Row", "Name", "Changed"),
    { ...collection(state.rootId, "Rows", ["two;Row", "one;Row"]), UpdateType: "Reset" }
  ]);
  updateRepeat();
  assert(host.querySelector("ul > li") === secondRow && host.querySelectorAll("ul > li")[1] === firstRow
    && firstInput.value === "editing" && firstInput.selectionStart === 1 && firstInput.selectionEnd === 3,
  "Reordering repeated rows recreated elements or disturbed editing");
  assert(secondRow?.querySelector("span")?.textContent === "Changed", "Streamed row changes did not update");
  state.applyServerCommands([{ ...collection(state.rootId, "Rows", []), UpdateType: "Reset" }]);
  updateRepeat();
  assert(host.querySelectorAll("ul > li, svg > g, tbody > tr, div.tk-component[data-repeat]").length === 0
    && !host.querySelector('[role="alert"]'),
    "An empty repeated collection should render nothing");

  const sparse = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<article data-repeat="Rows"><span>${SparseValue}</span><b>Still visible</b></article>'
    + '</div></root>', "Example");
  state.applyServerCommands([collection(state.rootId, "Rows", ["sparse;SparseRow"])]);
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const updateSparse = () => render(renderContent(sparse, state), host);
    updateSparse();
    const sparseRow = host.querySelector("article");
    assert(sparseRow?.querySelector("span")?.textContent === ""
      && sparseRow.querySelector("b")?.textContent === "Still visible"
      && !host.querySelector('[role="alert"]'), "Missing row values should not hide the rest of the row");
    state.applyServerCommands([attribute("sparse;SparseRow", "SparseValue", "Arrived")]);
    updateSparse();
    assert(host.querySelector("article") === sparseRow && sparseRow.querySelector("span")?.textContent === "Arrived",
      "A later streamed value should update the existing row");
    state.setAttributeLocally("sparse;SparseRow", "SparseValue", null);
    updateSparse();
    assert(host.querySelector("article") === sparseRow && sparseRow.querySelector("span")?.textContent === "",
      "A streamed null should clear the value without replacing the row");
  } finally {
    console.warn = originalWarn;
  }

  const missingRepeat = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override"><p data-repeat="Missing">${Name}</p></div></root>',
    "Example");
  render(renderContent(missingRepeat, state), host);
  assert(host.querySelector('[role="alert"]')?.textContent?.includes('Override list "Missing"'),
    "Missing collections on real objects should report an error");
  const nullState = new ViewState("$null$;Index");
  render(renderContent(missingRepeat, nullState), host);
  assert(!host.querySelector("p") && !host.querySelector('[role="alert"]'),
    "Missing collections on null-object placeholders should be empty");
  state.setAttributeLocally(state.rootId, "Missing", "not a collection");
  render(renderContent(missingRepeat, state), host);
  assert(host.querySelector('[role="alert"]')?.textContent?.includes("must be a collection"),
    "Non-collection values should report an error");
  render(null, host);
  return ["Root bindings respond to streamed values without recreating controls",
    "Nested lists resolve collection owners and interpolation against each row",
    "Override repeats support nested collections, controls, SVG, streamed updates and empty lists",
    "Missing row values render empty and later updates preserve the row",
    "Override repeats report invalid collections and tolerate null design objects"];
}

export interface OverrideActionCall {
  readonly kind: string;
  readonly className?: string;
  readonly action?: string;
  readonly row?: string;
  readonly owner?: string;
  readonly collection?: string;
  readonly event?: MouseEvent;
}

export function runOverrideActionTests(
  renderContent: (description: ViewDescription, state: ViewState) => unknown,
  calls: OverrideActionCall[]
): string[] {
  const host = document.createElement("div");
  const state = new ViewState("root;Example");
  const description = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<button type="button" class="custom ${Color}" data-action="Go">Launch ${Name}'
    + '<tk-action-metadata><tk-button id="Example.Go" BindInfoNesting="Example" BindInfoColumn="Go" AbstractAction="ActualGo"/></tk-action-metadata></button>'
    + '<article data-repeat="Rows"><button data-action="Do">Row ${Name}'
    + '<tk-action-metadata><tk-button id="Row.Do" BindInfoNesting="Row" BindInfoColumn="Do"/></tk-action-metadata></button></article>'
    + '<button disabled="disabled" data-action="Locked">Locked'
    + '<tk-action-metadata><tk-button id="Example.Locked" BindInfoNesting="Example" BindInfoColumn="Locked"/></tk-action-metadata></button>'
    + '<button data-action="Absent">Missing<tk-action-metadata error="Action Absent is missing."/></button>'
    + '</div></root>', "Example");
  state.applyServerCommands([
    { CType: "ServerUpdateCommand_UpdateAttribute", MNo: 1, VMClassId: state.rootId, Attribute: "Color", Value: "green", DataType: "String" },
    { CType: "ServerUpdateCommand_UpdateAttribute", MNo: 2, VMClassId: state.rootId, Attribute: "Name", Value: "Home", DataType: "String" },
    { CType: "ServerUpdateCommand_UpdateCollection", MNo: 3, VMClassId: state.rootId, Attribute: "Rows", UpdateType: "Add", NewValues: ["one;Row", "two;Row"], OldValues: null, NewValuesStartIndex: 0, OldValuesStartIndex: -1 },
    { CType: "ServerUpdateCommand_UpdateAttribute", MNo: 4, VMClassId: "one;Row", Attribute: "Name", Value: "First", DataType: "String" },
    { CType: "ServerUpdateCommand_UpdateAttribute", MNo: 5, VMClassId: "two;Row", Attribute: "Name", Value: "Second", DataType: "String" }
  ]);
  const update = () => render(renderContent(description, state), host);
  update();
  const rootButton = host.querySelector<HTMLButtonElement>('button[data-action="Go"]');
  const rowButtons = host.querySelectorAll<HTMLButtonElement>('button[data-action="Do"]');
  assert(rootButton?.textContent === "Launch Home" && rootButton.classList.contains("green")
    && !rootButton.disabled && rowButtons.length === 2, "Custom action buttons or their bindings were not rendered");
  assert(!host.querySelector("tk-action-metadata") && host.querySelector('[role="alert"]')?.textContent?.includes("Absent"),
    "Internal metadata should not render and unresolved actions should report errors");
  rootButton.click();
  assert(calls.length === 1 && calls[0].kind === "execute"
    && calls[0].className === "Example" && calls[0].action === "ActualGo"
    && calls[0].event instanceof MouseEvent, "Root action did not use the normal action name and event");
  calls.length = 0;
  const locked = host.querySelector<HTMLButtonElement>('button[data-action="Locked"]');
  assert(locked?.disabled, "An explicitly disabled action should remain disabled");
  locked.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  assert(calls.length === 0, "An explicitly disabled button must not execute on a dispatched click");
  rowButtons[1].click();
  const rowCalls = calls.slice();
  assert(rowCalls.length === 2 && rowCalls[0].kind === "select" && rowCalls[0].row === "two;Row"
    && rowCalls[0].owner === "root;Example" && rowCalls[0].collection === "Rows"
    && rowCalls[1].kind === "execute" && rowCalls[1].className === "Row" && rowCalls[1].action === "Do",
  "Repeated button did not select and execute against its own row");
  calls.length = 0;
  state.setAttributeLocally(state.rootId, "Go_Enabled", false);
  update();
  assert(host.querySelector('button[data-action="Go"]') === rootButton && rootButton.disabled,
    "Changing action enabled state should disable the existing button");
  rootButton.click();
  assert(calls.length === 0, "Disabled actions must not execute");
  state.setAttributeLocally(state.rootId, "Go_Visible", false);
  update();
  assert(!host.querySelector('button[data-action="Go"]'), "Invisible actions should not render");
  state.setAttributeLocally(state.rootId, "Go_Visible", true);
  state.setAttributeLocally(state.rootId, "Go_Enabled", true);
  state.setAttributeLocally("two;Row", "Do_Enabled", false);
  update();
  assert(host.querySelectorAll<HTMLButtonElement>('button[data-action="Do"]')[1].disabled
    && !host.querySelectorAll<HTMLButtonElement>('button[data-action="Do"]')[0].disabled,
  "Repeated action enabled state should come from its own row");
  render(null, host);
  return ["Custom action buttons preserve metadata, state, events and row context",
    "Missing actions report errors and disabled or invisible actions do not execute"];
}

export function runNestedActionSelectionTest(
  renderContent: (description: ViewDescription, state: ViewState) => unknown,
  calls: OverrideActionCall[]
): string {
  const host = document.createElement("div");
  const state = new ViewState("root;Example");
  state.applyServerCommands([
    { CType: "ServerUpdateCommand_UpdateCollection", MNo: 1, VMClassId: state.rootId, Attribute: "Rows", UpdateType: "Add", NewValues: ["one;Row", "two;Row"], OldValues: null, NewValuesStartIndex: 0, OldValuesStartIndex: -1 },
    { CType: "ServerUpdateCommand_UpdateCollection", MNo: 2, VMClassId: "one;Row", Attribute: "Children", UpdateType: "Reset", NewValues: [], OldValues: null, NewValuesStartIndex: 0, OldValuesStartIndex: -1 },
    { CType: "ServerUpdateCommand_UpdateCollection", MNo: 3, VMClassId: "two;Row", Attribute: "Children", UpdateType: "Add", NewValues: ["child;Child"], OldValues: null, NewValuesStartIndex: 0, OldValuesStartIndex: -1 }
  ]);
  const description = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<section data-repeat="Rows"><div data-repeat="Children">'
    + '<button data-action="Do">Do<tk-action-metadata>'
    + '<tk-button id="Child.Do" BindInfoNesting="Child" BindInfoColumn="Do"/>'
    + '</tk-action-metadata></button></div></section></div></root>', "Example");
  render(renderContent(description, state), host);
  host.querySelector<HTMLButtonElement>('button[data-action="Do"]')?.click();
  assert(calls.length === 3 && calls[0].kind === "queue" && calls[0].row === "two;Row"
    && calls[1].kind === "queue" && calls[1].row === "child;Child"
    && calls[2].kind === "execute" && calls[2].className === "Child" && calls[2].action === "Do",
  "Nested action should select each owning row before executing");
  render(null, host);
  return "Nested actions select parent and child rows before the standard action path";
}

export async function runActionPipelineTest(
  renderContent: (description: ViewDescription, state: ViewState) => unknown,
  steps: string[]
): Promise<string> {
  const host = document.createElement("div");
  const state = new ViewState("root;Example", "test-vm");
  const description = parseViewDescription(
    '<root name="Example"><div id="viewmodelSection" LayoutMode="Override">'
    + '<button data-action="Go">Go<tk-action-metadata>'
    + '<tk-button id="Example.Go" BindInfoNesting="Example" BindInfoColumn="Go"/>'
    + '</tk-action-metadata></button></div></root>', "Example");
  render(renderContent(description, state), host);
  host.querySelector<HTMLButtonElement>("button")?.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert(steps.join(",") === "confirm,flush,send:Example:Go,poll,wait",
    `Action did not follow the existing confirmation/update/transport flow: ${steps.join(",")}`);
  render(null, host);
  return "Custom action uses the existing confirmation, pending-update and transport flow";
}

export function runLiveRepeatTest(
  renderContent: (description: ViewDescription, state: ViewState) => unknown,
  state: ViewState
): string {
  const rows = state.getCollection(state.rootId, "Details");
  assert(rows.length > 0, "Live fixture requires streamed Details rows");
  const description = parseViewDescription(
    '<root name="ViewOneThing"><div id="viewmodelSection" LayoutMode="Override">'
    + '<article data-repeat="Details"><span>${Attribute1}</span>'
    + '<tk-textfield id="Details.Attribute1" BindInfoNesting="Details" BindInfoColumn="Attribute1"/>'
    + '</article></div></root>', "ViewOneThing");
  const host = document.createElement("div");
  render(renderContent(description, state), host);
  const rendered = host.querySelectorAll("article");
  assert(rendered.length === rows.length, "Live repeated row count does not match the streamed collection");
  rows.forEach((row, index) => {
    const expected = String(row.attributes.Attribute1 ?? "");
    assert(rendered[index].querySelector("span")?.textContent === expected
      && rendered[index].querySelector("input")?.value === expected,
    "Live repeated text or control did not match its streamed row");
  });
  render(null, host);
  return `Rendered ${rows.length} live Details rows with matching text and controls`;
}
