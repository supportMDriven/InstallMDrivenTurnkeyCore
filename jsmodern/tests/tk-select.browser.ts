import { render } from "lit";
import { VmValue } from "../core";
import { LitComponentContext } from "../src/components/control-context";
import { renderSelect } from "../src/components/standard/tk-select";

export function runSelectTests(): string[] {
  const host = document.createElement("div");
  let changed: VmValue = null;
  const context: LitComponentContext = {
    componentName: "tk-select",
    metadata: {
      tagName: "tk-select", wrapperClass: "", wrapperStyle: "",
      attributes: { BindInfoPicklistItemPres: "Caption" },
      taggedValues: {}, columns: [], layoutChildren: []
    },
    collection: [
      { id: "1", vmClassId: "1;Choice", className: "Choice", attributes: { Caption: null } },
      { id: "2", vmClassId: "2;Choice", className: "Choice", attributes: {} },
      { id: "3", vmClassId: "3;Choice", className: "Choice", attributes: { Caption: "Label" } },
      { id: "4", vmClassId: "4;Choice", className: "Choice", attributes: { Caption: 0 } }
    ],
    selectedExternalId: "1",
    displayValue: "", inputType: "", actionExecuting: false,
    label: "", placeholder: "Choose", helperText: "", errors: [],
    style: "", visible: true, enabled: true, readOnly: false, isGridCell: false,
    minSize: { width: 0, height: 0 },
    onChange: value => { changed = value; },
    setAttribute: async () => {},
    getStatusAttribute: () => undefined,
    getViewVariable: () => undefined,
    getObject: () => undefined,
    selectRow: () => {},
    uploadFile: async () => {},
    executeAction: async () => false,
    executeRowAction: async () => false,
    onError: error => { throw error; }
  };
  render(renderSelect(context), host);
  const select = host.querySelector("select");
  if (!select) {
    throw new Error("Select was not rendered");
  }
  const labels = Array.from(select.options, option => option.textContent?.trim());
  if (JSON.stringify(labels) !== JSON.stringify(["", "", "Label", "0"])) {
    throw new Error(`Unexpected option presentations: ${JSON.stringify(labels)}`);
  }
  if (select.value !== "1") {
    throw new Error("An option with a null presentation lost its selected ID");
  }
  select.value = "3";
  select.dispatchEvent(new Event("change"));
  if (changed !== "3") {
    throw new Error("Selection no longer sends the option ID");
  }
  render(null, host);
  return ["Null/missing presentations are blank; labels and zero are preserved",
    "Blank presentations preserve selection and ID-based updates"];
}
