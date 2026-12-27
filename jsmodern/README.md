# MDriven Turnkey Lit client

This directory is the independent Lit and TypeScript client. It is being
developed alongside the existing AngularJS and Blazor clients; it does not
replace or share their frontend runtime.

## Run against a Turnkey server

Install dependencies and build the client:

```sh
npm install
npm run typecheck
npm run build
```

The server serves this directory's static files under `/L/` and returns
`index.html` at `/L`. Open `/L#/Index` on a running Turnkey server to exercise
the client against its `api/Open`, `api/ServerStream`, and `api/UpdateMany`
endpoints. Hash routes accept the existing view, object-id, debug, and user
control parent segments. The base URL in `index.html` keeps assets and client
requests resolving correctly when the document is served at `/L`.
The application name links back to `/L#/Index`, with the global menu alongside
it in the top header. Opening one global-menu dropdown closes other open menus
while leaving its own nested submenu path available.

## Component extension contract

A control can request an application-provided Lit component with the
`Lit_Ext_Component` tagged value (also accepts the earlier `LitComponent`
and `Blazor_Ext_Component` spellings). For example:

```xml
<taggedvalue tag="Lit_Ext_Component" value="MySVGChart" />
```

This loads `/EXT_Components_lit/my-svg-chart/index.js` (resolved relative to the
`/L/` base, so it also works when the app runs in a sub-folder); the module must register
the `tk-lit-custom-my-svg-chart` custom element. PascalCase component names are
normalized to lowercase kebab-case folders. Add the file under
`EXT_Components_lit/my-svg-chart/` (next to `jsmodern/`) and deploy it as a static asset. The
Lit client does not need rebuilding when an extension file is added or changed.

The custom element receives a `context` property with the control metadata,
bound object and value (or collection rows), resolved label, placeholder,
helper text and style, visibility/enabled/read-only state, `isGridCell`, and
`minSize` in pixels. The size is `VMColWidth`/`VMColHeight` (or `VMRowHeight`)
multiplied by the control's `ColSpan`/`RowSpan`. It is informational for the
component; the wrapper does not apply it as `min-width`. The wrapper uses the
server-provided style (which carries the minimum dimensions, as in the Angular client)
and adds `min-height` from `minSize` only when that style has none.
Use `context.onChange(value)` to request a bound value update and
`context.executeAction(actionName, event)` to invoke an action. The latter
returns whether it completed successfully. Custom components can update a
sibling attribute with `context.setAttribute(name, value)`, read a status
attribute or view variable with `context.getStatusAttribute(name)` and
`context.getViewVariable(name)`, resolve a VM object by ID with
`context.getObject(vmClassId)`, select a bound collection row with
`context.selectRow(row)`, and invoke one of its row actions with
`context.executeRowAction(row, actionName)`. These operations keep Turnkey
communication and view-model state in the client. Components may be rendered
in a standalone control or in a grid cell. They should implement a `context`
setter and update their presentation when it changes.

```js
class SalesChart extends HTMLElement {
  set context(value) {
    this._context = value;
    this.render();
  }

  render() {
    if (!this._context) return;
    const summary = document.createElement("pre");
    summary.textContent = JSON.stringify(this._context.value ?? this._context.collection);
    this.replaceChildren(summary);
  }
}

customElements.define("tk-lit-custom-sales-chart", SalesChart);
```

`TimelineChart` and `SteppedAreaChart` use the corresponding Google Charts types
from the Angular client. They load Google's loader on demand through
`../EXT_Components_lit/_shared/google-charts.js`, rather than adding it to the Lit
bundle. Timeline data uses `Position`, `Name`, `Start`, and `End`; stepped-area
data uses `RowDate`, `Legend1`, and `Legend2`, with semicolon-separated labels
in the bound object's `<BindInfoColumn>_legend` attribute. These charts require
network access to `www.gstatic.com`.

Component names are restricted to lowercase kebab-case and map only to
`EXT_Components_lit/{normalized-name}/index.js` on the same origin. Extensions are trusted
application code. An invalid name, missing file, failed module, or module that
does not register its expected custom element displays a visible fallback
showing the component name, expected file, and load error.

Standard control overrides live separately in `components/overrides/`. For
example, `components/overrides/tk-textfield/index.js` replaces the default
`tk-textfield` renderer globally without requiring a metadata tag. Override
modules register `tk-lit-override-textfield` and receive the same `context`
contract as custom components. Add active override control tags to
`components/overrides/manifest.json`; the client loads that manifest once and
only imports declared overrides, avoiding 404 probes for missing components.
If the manifest is absent, all bundled standard renderers remain active. Copy
`components/overrides/not-in-effect-manifest.json` to `manifest.json` to enable
the example configuration. Undeclared overrides leave the bundled standard renderer active. See the folder READMEs and
`components/overrides/tk-textfield/index.js.example` for the copy-and-edit workflow.

Bundled standard renderers for buttons, checkboxes, date pickers, selects,
text areas, text fields, typography, and data grids live in individual
`src/components/standard/tk-*/` folders. The standard grid renderer owns its
table UI and interactions; the app shell supplies state and Turnkey callbacks.

Built-in control markup now carries MDriven class hooks, including
`tk-component`, `tk-input-field__*`, `tk-select__*`, `tk-checkbox__*`,
`tk-button__*`, `tk-data-table__*`, `tk-label__*`, `tk-input-field__helper`,
and `tk-select__dropdown-icon`. Dynamic `_Label`, `_Placeholder`,
`_HelperText`, `_Style`, `_Visible`, `_Enabled`, and `_ReadOnly` companion
attributes are resolved from the bound object, with the corresponding
`VM_Status` value as fallback where available. These class names are the
starting point for aligning the Lit client with the MDriven standard styles.
Numeric `StringFormat` metadata is applied for display while keeping formatted
numeric input editable and sending a numeric value back to Turnkey.
The global client stylesheet loads the Turnkey server's local Material Icons
font through a path relative to `/L/turnkey-lit.css`, with WOFF2 and TTF
sources, matching the existing Turnkey font definitions. It renders `Icon`
tagged values such as `3k_plus` and `10mp`.

## Current scope

`core/` contains the framework-independent Turnkey HTTP transport, stream
command decoder, and per-view state store. Associations and collections refer
to view-model IDs rather than holding parent object links. The Lit shell
fetches `GlobalActionsMeta2` once for its app-wide menu, then fetches the
Lit client's `ViewMetaLITClient` XML description per view. The menu and
its state survive hash-route changes. Active view sessions, including their
view-model data and server message cursor, are cached by view name and root
object ID for eight minutes; parsed view layouts are cached by view name.
Returning to a cached view resumes polling from its saved cursor. Nested
placing containers, wrapper styles, and generated layout styles from view
metadata drive flexbox/grid layouts and
basic text, numeric, date, picklist, and collection-table controls. Picklists
send the selected item's external ID through the bound column's `_AsExternalId`
companion, matching the existing Turnkey clients. The streamed current choice
is reflected on its matching option, including null choices. Null or missing
picklist item presentations display as empty strings, not object IDs. Collection
rows can be selected (updating `vCurrent`) and expose actions from streamed
Turnkey action commands through a row menu. Grids with row actions keep an
action-button column visible whether the menu is open or closed; double-click executes the first
enabled navigating row action in server sort order. Grid cells use column
headers as their visible labels instead of repeating control labels per row.

Grid headers sort the displayed rows locally, and their resize handles adjust
column widths without changing the server-side collection order. Rows are
rendered by VMClassId so edited rows retain a single stable DOM row while
moving to their new sorted position.
Grids tagged `MultiSelect=True` show a checkbox column that updates each row's
`vSelected` state independently of the single-current-row `vCurrent` state.
Row actions use Turnkey's
`ActionRowClick` endpoint with the row VMClassId, and server navigation
commands drive the client route using the server-provided view and context ID.
The left action panel combines actions for the current view, current nested
row, and application-level Save/Cancel actions from the server stream. A
hamburger toggle collapses the panel on desktop; it auto-collapses on narrow
screens and opens as a dismissible overlay without shifting the view.
Application-level actions appear first without group or subgroup headings.
The status message appears below the view content and remains hidden while its
message is an `OK` status.
Metadata-described buttons execute their bound view-model action via the
Turnkey `Action` endpoint; resulting stream commands update the view state,
including collection inserts/removals. Actions marked modal open in a native
HTML `<dialog>` using Turnkey's `OpenModal` flow. The dialog renders its own
view and supports normal view controls and actions, floating above the still
visible parent view with a mostly transparent backdrop. The dialog itself
omits the global menu and left action panel. Its footer has OK and Cancel
controls; OK is enabled only when the modal's `VM_Status.ModalOk_Enable` is
true. Cancel asks
for confirmation if Turnkey reports unsaved changes. Closing it (including
Escape) calls `ClosingModal`, restores the parent view, and applies its
resulting stream commands. Actions marked as popups use the same Turnkey
opening flow in a compact, click-positioned overlay, leaving the parent view
visible behind it. They omit the OK/Cancel footer and close when the user
clicks outside; that close is reported to Turnkey as accepted. The client also
connects to the Turnkey SignalR hub and sends edited values back through
`UpdateMany`.

### Override layouts

`ViewMetaLITClient` can set `LayoutMode="Override"` on `#viewmodelSection`
or the enclosing `root`. Missing `LayoutMode` or `LayoutMode="Standard"`
keeps the existing metadata layout; unknown modes report an error.
Override responses must remain well-formed XML, with control attribute casing
preserved and SVG elements in the `http://www.w3.org/2000/svg` namespace.

In override mode the client preserves surrounding HTML/SVG, text and styles,
while expanded `tk-*` metadata uses the existing bound control renderers,
custom components and overrides. Generated `tk-component` wrappers are folded
into their control rather than duplicated. The original root grid/flex classes
and grid-unit minimum sizes are not applied. The server should omit obsolete
placement styles from expanded wrappers.

Placing containers retain their visibility/style bindings. List-view placing
containers repeat their override child layout using the existing row bindings,
selection and actions. Empty list views display no placeholder message.
Grids retain their own column metadata and rendering.
Unexpanded `data-control`/`data-list` placeholders are not resolved by the client.

An ordinary HTML or SVG element can repeat for a collection in its current
context:

```html
<section>
  <article data-repeat="Details" class="detail ${CardClass}">
    <h3>${Attribute1}</h3>
    <p>${Attribute2}</p>
    <div data-control="Details.Attribute3"></div>
  </article>
</section>
```

The element itself is the row template; nested `data-repeat` elements use each
parent row's collections. Child value bindings and expanded controls use the
current row. Repeats update in streamed collection order, preserve existing
row elements by VMClassId, and render nothing for empty collections. Each
collection and referenced column must be streamed. Missing collections on a
null-object placeholder render empty; missing collections on real objects and
non-collection values report an error. Use a bare column name, not an
expression, and place the marker on an ordinary element rather than a control
or placing container. Plain repeats do not add selection, row actions, sorting
or grid behavior; use existing list/grid controls when those are needed.

An override can provide its own button for a ViewModel button control:

```html
<button type="button" class="my-action" data-action="NewButton">
  Get started
</button>
```

`data-action` names the button's ViewModel column in the current context, not
an arbitrary JavaScript expression. The server resolves its metadata and marks
the control as placed; do not also place it with `data-control`. Inside nested
repeats the client selects the relevant rows before executing the action.
The existing button's visibility, enabled/read-only state, confirmation,
pending-update handling and action execution remain in effect. The button's
contents and styling belong to the override; it may contain value bindings.
Unresolved, duplicated or non-button actions report an error. Only `<button>`
elements are supported and they use `type="button"`.

Override text and ordinary HTML/SVG attribute values support `${ColumnName}`:

```html
<section class="pink-card ${CardClass}" title="Count: ${SomeInt}">
  <h2>${SomeString}</h2>
  <div data-control="ViewOneThing_Copy.SomeDateTime"></div>
</section>
```

Bindings resolve against the root object at page level and the current row
inside list items (the innermost row for nested lists). Missing row columns
never fall back to root/current-selection values. Null renders as an empty
string; strings, numbers and booleans render as text, and dates as ISO strings.
Columns must be included in the streamed ViewModel, even if they have no control.
Missing columns render empty, including on Turnkey null-object placeholders
(`$null$;ClassName`). Because an absent value can also mean a column was not
streamed, the client logs a warning once per object class and column. Populated
columns on null-object placeholders still render normally. Unsupported value
types show a binding error in the layout.

These are one-way value bindings, updated by the normal ViewState subscription,
not JavaScript expressions or raw HTML injection. Mixed static/dynamic classes
retain their static part, and updates preserve the existing elements and input
editing state. URL attributes are validated after substitution as well.
Use bare column names, not dotted paths, function calls or expressions.
Bindings are not supported inside stylesheet text, `srcset`, or expanded
control metadata; existing control bindings remain unchanged. Attribute values
follow normal HTML string-attribute semantics, not Lit property/event/boolean
binding syntax.

Layout markup supports passive HTML and SVG elements, not scripts, embedded
documents, event-handler attributes or arbitrary custom elements. Unsupported
elements and unsafe link schemes report errors. Model-provided CSS is trusted
like existing metadata styles: the server must validate generated CSS and scope
it to the inner page, not the global shell.

### Refreshing metadata from the server

Send the SignalR client method `invalidateMetadata` (no arguments) on
`ClientPushHub` after installing the new definitions, for example
`Clients.Client(connectionId).SendAsync("invalidateMetadata")`. Target the
connections belonging to the affected session or application.

The client discards cached view descriptions, reloads the global menu and the
current view metadata, and refreshes the model stylesheet. It refetches the
current view's data and actions from `ServerStream` with cursor zero, keeping
the current VMId and page. Cached views, and a modal's parent view, are
refreshed when next active. Metadata requests already in flight cannot restore
an older definition after invalidation.

The server must make the new definitions and current action/data stream
available before sending the signal. As with other SignalR notifications, a
disconnected client can miss it. Cursor-zero requests use the server's normal
stream replay behavior, including its pruning of queued navigation messages.

The first `LostContext` response triggers metadata invalidation, reopens the
current view, and retries from cursor zero immediately and silently, without
reloading the browser page. If that recovery still reports a lost context,
further attempts display a warning and use a five-second delay. A successful
response resets this behavior for the next lost-context incident.

### Notifying injected editor scripts

The app dispatches a bubbling, composed `turnkey-view-rendered` event after
rendering a view. Install the listener early (for example with WebView2's
`AddScriptToExecuteOnDocumentCreatedAsync`):

```js
document.addEventListener("turnkey-view-rendered", event => {
  const { viewName, vmId, rootVMClassId, kind, viewElement } = event.detail;
  // Add editor handles within viewElement; initialization must be idempotent.
  console.log(viewName, vmId, rootVMClassId, kind, viewElement);
});
```

`kind` is `main`, `modal`, or `popup`; `viewElement` is that view's
`#viewmodelSection` inside the open app shadow root. The event fires for initial
render, navigation (including cached views), metadata refresh, and later
changes to the rendered controls. It can fire more than once for the same view,
so do not add duplicate handles or listeners. A listener attached after the
event does not receive a replay.

The event means the current Lit app render is complete and the current stream
batch has been applied; it does not mean all later stream batches, nested
custom-element renders, images, fonts, or stylesheets have finished. Controls
may therefore appear or change later. Observe nested shadow roots separately
if editor handles are needed inside them.

This is the first metadata-driven rendering slice. Runtime custom-component
loading is available for trusted application extensions. Built-in control
rendering is being separated incrementally; validation behavior, uploads, and
complete navigation behavior remain subsequent migration work.
# Shared Turnkey styles

The client loads the shared Turnkey stylesheets from `/Content` and the
model-specific stylesheet from `/L/Turnkey/StylesInModelCss`. Shared styles are
also linked into the Lit shadow root so they apply to rendered controls. The
model stylesheet's `unique` query value follows the SignalR connection ID and
is refreshed after reconnects.

`LController` replaces `__TURNKEY_APP_VERSION__` in `index.html` with the
server assembly's informational version (falling back to its assembly version).
This versions static stylesheet and JavaScript URLs to invalidate caches when
the deployed build changes. Set the assembly informational version in the
deployment build if it should match a specific Turnkey release.
