import { HubConnection, HubConnectionBuilder, LogLevel } from "@microsoft/signalr";
import { LitElement, css, html, nothing, TemplateResult } from "lit";
import { customElement, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import {
  ServerUpdateCommand,
  ServerActionCommand,
  ServerActionRemoveCommand,
  ModalCodeCloseCommand,
  NavigateCommand,
  TurnkeyTransport,
  ViewState,
  NULL_EXTERNAL_ID,
  VmAttributeValue,
  VmObject,
  VmValue
} from "../core";
import { parseViewRoute, viewRouteHash, ViewRoute } from "./router";
import { GlobalMenuDescription, GlobalMenuItem, parseGlobalMenu } from "./global-menu";
import { parseViewDescription, ViewDescription, ViewLayoutNode, ViewMetaControl } from "./view-meta";
import { OverrideActionBinding, renderOverrideLayout } from "./override-layout";
import { OverrideBindingError, readOverrideColumn } from "./override-bindings";
import { LitComponentContext } from "./components/control-context";
import { formatNumber } from "./components/standard/formatting";
import { appendOuterCSSGridClass } from "./components/standard/presentation";
import { renderInPlacePopup } from "./components/standard/tk-inplacepopup";
import { renderButton } from "./components/standard/tk-button";
import { renderCheckbox } from "./components/standard/tk-checkbox";
import { renderDatePicker } from "./components/standard/tk-datepicker";
import { renderSelect } from "./components/standard/tk-select";
import { renderTextArea } from "./components/standard/tk-textarea";
import { renderTextField } from "./components/standard/tk-textfield";
import { renderTypographyControl } from "./components/standard/tk-typography";
import { renderFileUpload } from "./components/standard/tk-file-upload";
import { renderImage } from "./components/standard/tk-image";
import { renderImageUpload } from "./components/standard/tk-image-upload";
import { renderTimePicker } from "./components/standard/tk-timepicker";
import { DataGridContext } from "./components/standard/tk-data-grid/context";
import { InactivityTimeout } from "./inactivity-timeout";
import { checkboxInteractive, dataGridStyles, renderDataGrid } from "./components/standard/tk-data-grid";
import {
  LeftSideMenuContext,
  LeftSideMenuGroup
} from "./components/standard/left-side-menu/context";
import {
  leftSideMenuStyles,
  renderLeftSideMenu as renderStandardLeftSideMenu
} from "./components/standard/left-side-menu";
import { ToolbarAction, ToolbarContext, ToolbarEntry } from "./components/standard/toolbar/context";
import { renderToolbar as renderStandardToolbar, toolbarStyles } from "./components/standard/toolbar";
import type { ViewLoadingContext } from "./components/standard/view-loading/context";
import { renderViewLoading as renderStandardViewLoading, viewLoadingStyles } from "./components/standard/view-loading";
import {
  ApplicationNameContext,
  GlobalActionsContext,
  HeaderSpaceContext,
  LeftSideToggleContext,
  LoginSectionContext
} from "./components/standard/global-header/context";
import {
  renderApplicationName,
  renderGlobalActions,
  renderHeaderSpace,
  renderLeftSideToggle,
  renderLoginSection
} from "./components/standard/global-header";
import {
  renderRuntimeComponent,
  resolveRuntimeComponent,
  resolveRuntimeOverride,
  isValidOverrideTag,
  namedOverrideFolders,
  runtimeComponentName
} from "./components/runtime-component";

type RuntimeComponentStatus =
  | { readonly state: "loading"; readonly fileUrl: string }
  | { readonly state: "loaded"; readonly fileUrl: string }
  | { readonly state: "absent"; readonly fileUrl: string }
  | { readonly state: "failed"; readonly fileUrl: string; readonly error: string };

interface AppInfo {
  InstanceId?: number;
  SuggestCallbackInSecs?: number;
  IsDirty?: boolean;
  LostContext?: boolean;
  ServerStatus?: string;
  WindowHeader?: string;
  GlobalActionEorVName?: string[] | null;
  GlobalActionEorVEnable?: boolean[] | null;
  GlobalActionEorVVisible?: boolean[] | null;
}

interface RowContextMenu {
  readonly rowVMClassId: string;
  readonly collectionOwnerId: string;
  readonly collectionName: string;
  readonly isListView?: boolean;
  readonly x: number;
  readonly y: number;
}

interface GridSort {
  readonly column: string;
  readonly direction: "ascending" | "descending";
}

interface UploadState {
  readonly fileName: string;
  readonly progress: number;
  readonly uploading: boolean;
  readonly error?: string;
}

interface LeftActionGroup {
  readonly className: string;
  readonly name: string;
  readonly target?: VmObject;
  readonly actions: readonly ServerActionCommand[];
}

interface ViewSessionSnapshot {
  readonly route: ViewRoute;
  readonly viewReady: boolean;
  readonly viewState?: ViewState;
  viewDescription?: ViewDescription;
  readonly appInfo?: AppInfo;
  readonly viewActions: ServerActionCommand[];
  readonly selectedRows: Map<string, string>;
  readonly gridSorts: Map<string, GridSort>;
  readonly gridColumnWidths: Map<string, number>;
  readonly statusMessage: string;
  readonly errorMessage: string;
  readonly pendingUpdates: Map<string, ReturnType<ViewState["setAttribute"]>>;
  readonly stateUnsubscribe?: () => void;
  readonly activeModal?: ActiveModal;
}

type CachedViewSession = Omit<ViewSessionSnapshot, "stateUnsubscribe" | "activeModal">;

interface CachedViewSessionEntry {
  readonly session: CachedViewSession;
  lastUsedAt: number;
}

interface ActiveModal {
  readonly action: ServerActionCommand;
  readonly actionContextId: string;
  readonly parent: ViewSessionSnapshot;
  readonly modalVMId: string;
  readonly popupPosition?: { readonly x: number; readonly y: number };
}

interface RenderedViewSnapshot {
  readonly description: ViewDescription;
  readonly section: HTMLElement;
  readonly controls: readonly Element[];
  readonly componentStatuses: ReadonlyMap<string, RuntimeComponentStatus>;
}

function isVmValue(value: VmAttributeValue): value is VmValue {
  return !Array.isArray(value);
}

function isServerActionCommand(command: ServerUpdateCommand): command is ServerActionCommand {
  return command.CType === "ServerUpdateCommand_Action"
    && typeof command.VMClassName === "string"
    && typeof command.Action === "string"
    && typeof command.Enable === "boolean"
    && typeof command.Presentation === "string"
    && typeof command.SortKey === "string"
    && typeof command.ActionRenderPosition === "string";
}

function isServerActionRemoveCommand(command: ServerUpdateCommand): command is ServerActionRemoveCommand {
  return command.CType === "ServerUpdateCommand_ActionRemove"
    && typeof command.VMClassName === "string"
    && typeof command.Action === "string"
    && typeof command.ActionRenderPosition === "string";
}

function isNavigateCommand(command: ServerUpdateCommand): command is NavigateCommand {
  return command.CType === "ServerUpdateCommand_Navigate"
    && typeof command.TargetIsInAppAndAngular === "boolean"
    && typeof command.View === "string"
    && typeof command.Id === "string"
    && typeof command.IsModal === "boolean"
    && typeof command.IsPopUp === "boolean"
    && typeof command.NewTab === "boolean";
}

function mergeClassNames(...values: string[]): string {
  return [...new Set(values.flatMap(value => value.split(/\s+/).filter(Boolean)))].join(" ");
}

@customElement("turnkey-lit-app")
class TurnkeyLitApp extends LitElement {
  static styles = [css`
    :host { box-sizing: border-box; display: flex; flex-direction: column; height: 100vh; height: 100dvh; min-height: 0; overflow: hidden; }
    header { flex: 0 0 auto; position: relative; z-index: 50; }
    header[hidden] { display: none; }
    nav { align-items: center; background: #fff; border-bottom: 1px solid #dce1e5; display: flex; flex-wrap: wrap; gap: 0.4rem; padding: 0.6rem 1rem; }
    header nav { background: transparent; border: 0; flex: 0 1 auto; min-width: 0; padding: 0; }
    .navbar__space { flex: 1 1 0; min-width: 0; }
    .navbar--desktop tk-lit-override-global-actions { display: flex; flex: 0 1 auto; min-width: 0; }
    tk-lit-override-login-section { display: flex; margin-left: auto; }
    header nav ul { margin: 0; padding: 0; }
    header .navbar__item.dropdown { position: relative; }
    :where(header button.navbar__link, header button.dropdown__link) { background: transparent; border: 0; cursor: pointer; font-family: inherit; text-align: left; }
    header .navbar__link { width: auto; }
    header .dropdown__menu { z-index: 60; }
    header .menu-divider { background: #e5e5e5; height: 1px; margin: 1px 0; padding: 0; }
    header .navbar__toggle { border: 0; padding: 0; }
    header .caret { border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 4px solid currentColor; display: inline-block; height: 0; vertical-align: middle; width: 0; }
    .login-section { align-items: center; display: flex; margin-left: auto; }
    .login-section form { margin: 0; }
    .login-section ul.navbar__list, .login-section ul { align-items: center; display: flex !important; flex-direction: row !important; gap: 0.25rem; list-style: none; margin: 0; padding: 0; width: auto; }
    .login-section li.navbar__item, .login-section li { display: block; float: none; margin: 0; padding: 0; }
    .login-section a { align-items: center; border-radius: 0.25rem; display: inline-flex; gap: 0.3rem; padding: 0.45rem 0.65rem; text-decoration: none; }
    .login-section a:hover { background: #ffffff22; }
    nav summary:hover, nav button:hover { background: #edf1f4; }
    main { box-sizing: border-box; display: flex; flex: 1 1 auto; flex-direction: column; margin: 0; min-height: 0; overflow: hidden; padding: 0; width: 100%; }
    .workspace-toolbar { align-items: center; display: flex; margin-bottom: 0.5rem; }
    .workspace-toolbar .action-toggle { background: white; border: 1px solid #c7d0d7; border-radius: 0.3rem; color: #263746; font-size: 1.25rem; line-height: 1; padding: 0.4rem 0.55rem; }
    .workspace-toolbar .action-toggle:hover, .workspace-toolbar .action-toggle:focus-visible { background: #edf1f4; }
    .workspace-shell { flex: 1 1 auto; min-height: 0; position: relative; }
    .view-workspace { align-items: stretch; display: grid; gap: 0; grid-template-columns: 230px minmax(0, 1fr); height: 100%; min-height: 0; }
    .view-workspace.actions-closed { grid-template-columns: minmax(0, 1fr); }
    .view-content { background: transparent; box-sizing: border-box; min-height: 0; min-width: 0; overflow: auto; padding: 0; }
    .view-content:has(> .view-loading-area) { display: flex; flex-direction: column; }
    .view-loading-area { display: grid; flex: 1 0 auto; min-height: 0; }
    :host #viewmodelWrapper { grid-column: auto; height: 100%; }
    .view-dialog .view-content, .popup-panel .view-content { background: transparent; padding: 0; }
    .view-dialog .view-workspace { grid-template-columns: minmax(0, 1fr); }
    dialog.view-dialog { border: 0; border-radius: 0.5rem; box-shadow: 0 1rem 3rem #0005; max-height: min(90vh, 60rem); max-width: min(90vw, 75rem); overflow: auto; padding: 1.25rem; width: min(75rem, calc(100vw - 2rem)); }
    dialog.view-dialog::backdrop { background: #15232d33; }
    dialog.confirm-dialog { border: 0; border-radius: 0.5rem; box-shadow: 0 1rem 3rem #0005; padding: 1.25rem; }
    dialog.confirm-dialog::backdrop { background: #15232d55; }
    dialog.view-dialog .view-canvas { margin: 0; }
    .popup-backdrop { background: transparent; inset: 0; position: fixed; z-index: 1000; }
    .popup-panel { background: white; border: 0; border-radius: 4px; box-shadow: 0 5px 5px -3px #0003, 0 8px 10px 1px #00000024, 0 3px 14px 2px #0000001f; box-sizing: border-box; display: flex; flex-direction: column; left: var(--popup-x); margin: 0; max-height: 100vh; max-width: 100vw; min-width: min(20rem, 100vw); overflow: hidden; padding: 0; position: fixed; top: var(--popup-y); width: max-content; }
    .popup-panel > .view-workspace { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 1rem 1rem; }
    .popup-panel > .modal-header { margin-bottom: 0; padding: 0.5rem; }
    .popup-panel .view-workspace { grid-template-columns: minmax(0, 1fr); }
    .popup-panel .view-canvas { margin: 0; }
    .modal-actions { background: white; border-top: 1px solid #dce1e5; display: flex; flex: 0 0 auto; gap: 0; justify-content: flex-end; margin-top: 1rem; padding-top: 1rem; }
    .view-dialog > .modal-actions { position: static; }
    dialog.view-dialog[open] { display: flex; flex-direction: column; overflow: hidden; resize: both; min-width: 20rem; min-height: 12rem; max-width: calc(100vw - 0.5rem); max-height: calc(100vh - 0.5rem); }
    .modal-header { cursor: move; touch-action: none; user-select: none; }
    dialog.view-dialog[open] > .view-workspace { flex: 1 1 auto; min-height: 0; overflow: auto; }
    .modal-header { align-items: center; border-bottom: 0.0667rem solid rgba(0, 0, 0, 0.12); display: flex; flex: 0 0 auto; gap: 0.25rem; justify-content: flex-end; margin-bottom: 0.5rem; padding-bottom: 0.25rem; }
    .modal-header__button { align-items: center; background: transparent; border: 0; border-radius: 50%; color: inherit; cursor: pointer; display: inline-flex; height: 2rem; justify-content: center; padding: 0; width: 2rem; }
    .modal-header__button:hover { background: rgba(0, 0, 0, 0.08); }
    .modal-actions button { background: transparent; border: 0.0667rem solid currentColor; border-radius: 0.5rem; box-sizing: border-box; cursor: pointer; font: inherit; font-size: 0.8333rem; font-weight: 500; height: 2.25rem; margin-left: 0.8333rem; min-width: 8.333rem; padding: 0 0.3rem; }
    .modal-actions button[type="submit"] { color: rgb(93, 184, 91); }
    .modal-actions button[type="button"] { color: rgb(211, 46, 46); }
    .modal-actions button:hover:not(:disabled) { background: color-mix(in srgb, currentColor 10%, transparent); }
    .modal-actions button:disabled { cursor: default; opacity: 0.55; }
    .status { background: white; border-radius: 0.4rem; margin-bottom: 1rem; padding: 0.8rem 1rem; }
    .status[hidden] { display: none; }
    .tk-snackbar[popover] { background: transparent; border: 0; color: inherit; inset: auto 0 0 0; margin: 8px; max-width: none; overflow: visible; padding: 0; pointer-events: none; width: auto; }
    .tk-snackbar__label .mi { margin-right: 0.5rem; vertical-align: middle; }
    .error { border-left: 0.25rem solid #b3261e; color: #8c1d18; }
    .notice { color: #52616b; }
    section.view-canvas { background: transparent; border-radius: 0; overflow: visible; }
    section h2:where(:not(.override-layout h2)) { background: #edf1f4; font-size: 1rem; margin: 0; padding: 0.8rem 1rem; }
    .view-canvas { gap: 1rem; min-width: 0; }
    .tk-input-field { padding-top: 0; }
    .view-canvas.CSSGridRendering { align-content: start; gap: 0; }
    .view-content:has(> .view-canvas.CSSGridRendering) { display: flex; flex-direction: column; }
    .view-content > .view-canvas.CSSGridRendering { box-sizing: border-box; flex: 1 1 0; min-height: 0; }
    .view-canvas.CSSGridRendering > .tk-data-table { contain: inline-size; }
    .view-content > .view-canvas:has(> .tk-data-table) { box-sizing: border-box; height: 100%; margin: 0; }
    /* Like AngularJS: the wrapper (not the section) scrolls and its single auto column grows to the content's min-content width. */
    .view-content:has(> .view-canvas.FlexboxRendering) { display: flex; flex-direction: column; grid-template-columns: auto; overflow: auto; }
    .view-content > .view-canvas.FlexboxRendering { box-sizing: border-box; display: flex; flex: 1 1 0; flex-direction: column; min-width: auto; overflow: visible !important; margin: 0; }
    .view-canvas.FlexboxRendering > .tk-placingcontainer { flex: 1 1 auto; min-height: 0; min-width: 0; }
    :where(.view-canvas.FlexboxRendering .tk-placingcontainer) { min-height: 0; }
    :where(.view-canvas.FlexboxRendering .tk-placingcontainer .tk-placingcontainer:not(.pcframe):not(:has(> .pcframe))) { min-height: min-content; }
    .view-canvas.FlexboxRendering .tk-placingcontainer.pcframe { overflow-y: auto; }
    .view-canvas.FlexboxRendering > .tk-placingcontainer > .tk-placingcontainer > .tk-placingcontainer.pcframe { flex-shrink: 0; overflow-y: visible; }
    .view-content > .view-canvas { box-sizing: border-box; }
    .view-content > .view-canvas.override-layout { display: block; min-height: 100%; }
    .tk-list-view__row--current:has(> .tk-placingcontainer) { background: transparent; }
    .view-canvas.FlexboxRendering > .tk-placingcontainer:not(:has(.tk-data-table)) { flex: 0 0 auto; height: auto; max-height: none; }
    dialog.view-dialog .view-content, .popup-panel .view-content { overflow: visible; }
    dialog.view-dialog .view-content > .view-canvas.FlexboxRendering, .popup-panel .view-content > .view-canvas.FlexboxRendering { flex: 0 0 auto; overflow: visible; }
    .view-canvas > .tk-data-table { display: flex; flex-direction: column; }
    .view-canvas:not(.CSSGridRendering) > .tk-data-table { min-height: 0; }
    .view-canvas .tk-data-table > .tk-data-table__content { flex: 1 1 auto; height: 0; overflow: auto; }
    :where(.view-canvas .tk-data-table > .tk-data-table__content) { min-height: 0; }
    .view-canvas:not(.CSSGridRendering) .tk-data-table:has(> .tk-data-table__content--min-height):not([style*="flex-grow:0"]):not([style*="min-height"]) { min-height: calc(var(--advanced-table-min-height, 250px) + 46px) !important; }
    .view-canvas .tk-data-table[style*="flex-grow:0"][style*="min-height"]:has(> .tk-data-table__content) { height: 0; }
    .view-canvas .tk-data-table[style*="flex-grow:0"][style*="min-height"]:has(> .tk-data-table__content--min-height) { height: auto; }
    .view-canvas .tk-data-table[style*="flex-grow:0"] > .tk-data-table__content--min-height { flex: 0 0 auto; height: var(--advanced-table-min-height, 250px); }
    :where(.view-canvas:not(.CSSGridRendering) .tk-data-table > .tk-data-table__content--min-height) { min-height: var(--advanced-table-min-height, 250px); }
    .view-canvas.CSSGridRendering .tk-data-table > .tk-data-table__content--min-height { min-height: 0; }
    .svg100percent svg { height: 100%; width: 100%; }
    .view-control { min-width: 0; }
    .view-control h1, .view-control h2, .view-control h3, .view-control p { margin: 0; }
    .view-control label, .tk-label { display: block; }
    .view-control input, .view-control select { box-sizing: border-box; font: inherit; padding: 0.45rem; width: 100%; }
    .view-control input[type="checkbox"] { width: auto; }
    .tk-component { min-width: 0; }
    .tk-input-field__container { display: flex; flex-direction: column; gap: 0.25rem; }
    .tk-input-field__native, .tk-select__native, .tk-textarea__native { box-sizing: border-box; font: inherit; width: 100%; }
    .tk-timepicker .tk-input-field__container, .tk-timepicker .tk-input-field__native { width: 100%; }
    .tk-checkbox__inner { align-items: center; display: flex; gap: 0.5rem; }
    .view-control .tk-checkbox__label { display: inline-flex; margin: 0; }
    .tk-label__icon { display: inline-block; margin-inline: 0.25rem; }
    .tk-button__native { align-items: center; display: inline-flex; font: inherit; gap: 0.35rem; }
    .tk-button__text { display: inline-block; }
    .tk-data-table__cell .tk-button { max-width: none !important; min-width: 0 !important; }
    .mi, .material-icons { color: currentColor; direction: ltr; display: inline-block; font-family: "Material Icons"; font-feature-settings: "liga"; font-size: 1.2em; font-style: normal; font-weight: 400; letter-spacing: normal; line-height: 1; text-rendering: optimizeLegibility; text-transform: none; white-space: nowrap; -webkit-font-feature-settings: "liga"; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
    .tk-select { position: relative; }
    .tk-select__dropdown-icon { pointer-events: none; }
    .tk-select__native { padding-right: 2rem; }
    .tk-input-field__helper { color: #5d6870; font-size: 0.875rem; }
    .constraints { position: fixed; left: 8px; bottom: 8px; z-index: 80; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
    .constraints.docked { left: 0; bottom: 0; width: 230px; }
    .constraints.docked .constraints-panel { position: absolute; left: 230px; bottom: 0; width: max-content; }
    .validation-card { display: inline-flex; align-items: center; gap: 8px; padding: 0.5rem 0.8rem; border: 1px solid rgb(224,224,224); border-radius: 4px; color: inherit; background: rgba(var(--error-clr, 179,38,30), .05); cursor: pointer; font-family: inherit; box-shadow: 0 11px 15px -7px rgba(0,0,0,.2), 0 24px 38px 3px rgba(0,0,0,.14), 0 9px 46px 8px rgba(0,0,0,.12); opacity: .4; transition: opacity .1s linear; text-align: left; }
    .constraints .validation-card { display: inline-flex; flex-direction: row; }
    .validation-card:hover { opacity: 1; }
    .validation-card .material-icons { color: rgb(255,255,255); font-size: 1.25rem; pointer-events: none; }
    .validation-card.error { background: rgb(var(--error-clr, 179,38,30)); color: rgb(var(--text-on-error, 255,255,255)); }
    .validation-card.warning { background: rgb(var(--warning-color, 178,106,0)); color: rgb(var(--text-on-warning, 255,255,255)); }
    .validation-card.info { background: rgb(var(--info-clr, 31,111,178)); color: rgb(var(--text-on-info, 255,255,255)); }
    .docked .validation-card { margin: 8px; padding: 1rem 0.8rem; opacity: 1; box-shadow: none; color: inherit; }
    .docked .validation-card .material-icons { font-size: 2.25rem; }
    .docked .validation-card.error { background: rgba(var(--error-clr, 179,38,30), .05); }
    .docked .validation-card.warning { background: rgba(var(--warning-color, 178,106,0), .05); }
    .docked .validation-card.info { background: rgba(var(--info-clr, 31,111,178), .05); }
    .docked .validation-card.error .material-icons { color: rgb(var(--error-clr, 179,38,30)); }
    .docked .validation-card.warning .material-icons { color: rgb(var(--warning-color, 178,106,0)); }
    .docked .validation-card.info .material-icons { color: rgb(var(--info-clr, 31,111,178)); }
    .validation-card__content { display: inline-flex; flex-direction: column; align-items: flex-start; justify-content: center; }
    .validation-card__title { font-size: 1rem; font-weight: 500; }
    .validation-card__subtitle { font-size: .75rem; font-weight: 400; white-space: nowrap; }
    .constraints-panel { max-width: 400px; max-height: 350px; overflow-y: auto; background: #fff; color: #222; border-radius: 4px; box-shadow: 0 11px 15px -7px rgba(0,0,0,.2), 0 24px 38px 3px rgba(0,0,0,.14), 0 9px 46px 8px rgba(0,0,0,.12); }
    .constraints-group + .constraints-group { margin-top: 5px; }
    .constraints-title { display: flex; align-items: center; gap: 8px; font-weight: 500; padding: .5rem 1rem; border-radius: 4px 4px 0 0; color: rgb(var(--text-on-custom, 255,255,255)); background: rgb(var(--custom-clr)); }
    .constraints-title .material-icons { font-size: 1.5rem; }
    .constraints-group.error { --custom-clr: var(--error-clr, 179,38,30); --text-on-custom: var(--text-on-error, 255,255,255); }
    .constraints-group.warning { --custom-clr: var(--warning-color, 178,106,0); --text-on-custom: var(--text-on-warning, 255,255,255); }
    .constraints-group.info { --custom-clr: var(--info-clr, 31,111,178); --text-on-custom: var(--text-on-info, 255,255,255); }
    .constraints-message { display: flex; align-items: center; gap: 8px; padding: .5rem 1rem; font-size: .875rem; }
    .constraints-message .material-icons { font-size: .625rem; color: rgb(var(--custom-clr)); }
    .tk-input-field__error { color: #b3261e; font-size: 0.875rem; display: block; }
    .tk-input-field--invalid input, .tk-input-field--invalid textarea, .tk-input-field--invalid select { border-color: #b3261e !important; box-shadow: 0 0 0 1px #b3261e; }
    .tk-input-field__validation-state { color: #a12622; font-size: 0.875rem; }
    .tk-image-upload__interactive.uploading { opacity: 1; }
    .tk-image-upload__interactive[hidden] { display: none !important; }
    .tk-inplacepopup { position: relative; }
    .tk-inplacepopup__popup { background: #fff; border: 0.5px solid #D0D5DD; border-radius: 8px; box-shadow: 0 10px 6px rgba(0,0,0,.04), 0 2px 1px rgba(0,0,0,.05); box-sizing: border-box; min-width: 16rem; padding: 8px; }
    .tk-inplacepopup__popup.hidden { display: none; }
    .tk-inplacepopup__popup.right-aligned { right: 0; top: 30px !important; }
    .tk-inplacepopup__popup.left-aligned { left: 0; top: 30px !important; }
    .tk-lit-component-loading, .tk-lit-component-missing { border: 1px dashed #9aa7af; border-radius: 0.25rem; padding: 0.75rem; }
    .tk-lit-component-missing { overflow: auto; overflow-wrap: anywhere; }
    .tk-lit-component-missing { background: #fff5f3; color: #7d211d; }
    table { border-collapse: collapse; width: 100%; }
    .view-control table { table-layout: fixed; }
    th, td { border-bottom: 1px solid #e1e5e8; overflow: hidden; padding: 0.5rem; text-align: left; text-overflow: ellipsis; }
    th { background-clip: padding-box; background-color: white; box-shadow: inset 0 -1px 0 #e1e5e8; position: relative; }
    thead th { background-color: white; }
    .row-selection-cell { padding-left: 0.25rem; padding-right: 0.25rem; text-align: center; text-overflow: clip; }
    .grid-sort-button { background: transparent; border: 0; color: inherit; font: inherit; font-weight: 600;     padding: 0; text-align: left; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        th { white-space: nowrap; }
        .grid-sort-button:hover { text-decoration: underline; }
    .grid-resize-handle { bottom: 0; cursor: col-resize; position: absolute; right: 0; top: 0; touch-action: none; width: 0.5rem; z-index: 1; }
    .tk-data-table__content--advanced .tk-data-table__header-cell .grid-resize-handle {
      bottom: 0;
      display: block;
      position: absolute;
      right: 0;
      top: 0;
      width: 0.5rem;
    }
    .grid-resize-handle:hover, .grid-resize-handle:focus-visible { background: #597b91; outline: 0; }
    tbody tr.current-row { background: #e8f1f8; }
    .tk-list-view__row { min-width: 0; }
    .tk-list-view__row--current { background: #e8f1f8; }
    .row-menu-cell { padding: 0.2rem; white-space: nowrap; width: 1%; }
    .row-menu-trigger { background: transparent; border: 0; border-radius: 0.25rem; padding: 0.25rem 0.5rem; }
    .row-menu-trigger:hover, .row-menu-trigger:focus-visible { background: #edf1f4; }
    .row-context-menu { background: white; border: 1px solid #c7d0d7; border-radius: 0.3rem; box-shadow: 0 0.25rem 0.75rem #0003; min-width: 12rem; padding: 0.25rem; position: fixed; z-index: 10000; }
    .row-context-menu button { background: transparent; border: 0; display: block; padding: 0.45rem 0.7rem; text-align: left; width: 100%; }
    .row-context-menu button:hover:not(:disabled), .row-context-menu button:focus-visible { background: #edf1f4; }
    .row-context-menu button:disabled { color: #818a90; cursor: default; }
    .row-menu-group { color: #3d3d3d; font-size: 12px; margin-top: 10px; padding: 5px 24px 5px 12px; } .row-menu-group:first-child { margin-top: 0; }
    dl { display: grid; gap: 0.75rem 1rem; grid-template-columns: minmax(9rem, 0.35fr) 1fr; margin: 0; padding: 1rem; }
    dt { color: #53616b; overflow-wrap: anywhere; }
    dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    input { box-sizing: border-box; font: inherit; padding: 0.4rem; width: 100%; }
    .reference, .collection { color: #52616b; }
    button { cursor: pointer; font: inherit; }
    .action-panel-backdrop { display: none; }
    @media (max-width: 600px) {
      .view-workspace { grid-template-columns: 1fr; }
      dl { grid-template-columns: 1fr; gap: 0.25rem; }
      dd { margin-bottom: 0.6rem; }
    }
    @media (max-width: 760px) {
      .view-workspace { display: grid; grid-template-columns: minmax(0, 1fr); }
      .view-workspace > .view-content { width: 100%; }
      .action-panel-backdrop:not([hidden]) { background: #15232d55; border: 0; display: block; inset: 0; padding: 0; position: fixed; z-index: 19; }
    }
  `, dataGridStyles, leftSideMenuStyles, toolbarStyles, viewLoadingStyles];

  @state() private route: ViewRoute = parseViewRoute(window.location.hash);
  @state() private viewReady = false;
  @state() private dataErrors = new Map<string, string[]>();
  @state() private constraintsOpen = false;
  @state() private viewState?: ViewState;
  @state() private viewDescription?: ViewDescription;
  @state() private appInfo?: AppInfo;
  @state() private globalMenu?: GlobalMenuDescription;
  @state() private viewActions: ServerActionCommand[] = [];
  @state() private actionPanelOpen = !window.matchMedia("(max-width: 760px)").matches;
  private syncedSidebarMemory?: boolean;
  private readonly navbarMedia = window.matchMedia("(min-width: 768px)");
  @state() private navbarDesktop = this.navbarMedia.matches;
  @state() private navbarMenuOpen = false;
  private readonly handleNavbarViewportChange = (): void => {
    this.navbarDesktop = this.navbarMedia.matches;
    this.navbarMenuOpen = false;
  };
  @state() private mobileViewport = window.matchMedia("(max-width: 760px)").matches;
  @state() private selectedRows = new Map<string, string>();
  @state() private gridSorts = new Map<string, GridSort>();
  @state() private gridColumnWidths = new Map<string, number>();
  @state() private uploadStates = new Map<string, UploadState>();
  private parentScrollTop?: number;
  private parentScrollRestoreOnce = false;
  @state() private rowContextMenu?: RowContextMenu;
  @state() private openInPlacePopups = new Map<string, "left-aligned" | "right-aligned">();
  @state() private seekerMoreMenu?: { x: number; y: number };
  @state() private activeModal?: ActiveModal;
  @state() private statusMessage = "Opening view…";
  @state() private errorMessage = "";
  @state() private runtimeComponentStatuses = new Map<string, RuntimeComponentStatus>();

  private readonly transport = new TurnkeyTransport(new URL("../api/", document.baseURI).toString());
  private connection?: HubConnection;
  private stateUnsubscribe?: () => void;
  private pollTimer?: number;
  private pollController?: AbortController;
  private routeGeneration = 0;
  private pendingUpdates = new Map<string, ReturnType<ViewState["setAttribute"]>>();
  private updateTimer?: number;
  private globalMenuLoad?: Promise<void>;
  private readonly globalActionStatus = new Map<string, { enabled: boolean; visible: boolean }>();
  private readonly executingActions = new Set<string>();
  private readonly cachedViewSessions = new Map<string, CachedViewSessionEntry>();
  private readonly viewDescriptions = new Map<string, ViewDescription>();
  private readonly viewDescriptionRequests = new Map<string, Promise<ViewDescription>>();
  private metadataVersion = 0;
  private readonly streamRefreshVersions = new WeakMap<ViewState, number>();
  private readonly contextsToReopen = new WeakSet<ViewState>();
  private readonly recoveringContexts = new WeakSet<ViewState>();
  private readonly refreshPendingValues = new WeakMap<ViewState, Map<string, {
    vmClassId: string;
    attribute: string;
    value: VmValue;
  }>>();
  private readonly runtimeComponentRequests = new Map<string, Promise<void>>();
  private readonly runtimeOverrideRequests = new Map<string, Promise<void>>();
  private readonly renderedViews = new Map<ViewState, RenderedViewSnapshot>();
  private viewRenderedNotificationPending = false;
  private runtimeOverrideManifestRequest?: Promise<ReadonlySet<string>>;
  private closingModal?: ActiveModal;
  private lastPopupClickPosition = { x: 16, y: 16 };
  private readonly gridSelectionAnchors = new Map<string, string>();
  private columnResize?: {
    readonly gridKey: string;
    readonly columnIndex: number;
    readonly startX: number;
    readonly startWidth: number;
    readonly columnElement: HTMLTableColElement;
  };
  private readonly actionPanelMedia = window.matchMedia("(max-width: 760px)");
  private readonly handleActionPanelViewportChange = (event: MediaQueryListEvent): void => {
    this.mobileViewport = event.matches;
    if (event.matches) {
      this.actionPanelOpen = false;
    }
  };

  private readonly inactivityTimeout = new InactivityTimeout({
    onTimedOut: () => {
      this.routeGeneration++;
      this.pollController?.abort();
      window.location.href = new URL("../Turnkey/Timedout", document.baseURI).toString();
    }
  });
  private appliedTimeoutDescription: ViewDescription | undefined;

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("hashchange", this.handleRouteChange);
    window.addEventListener("beforeunload", this.handleBeforeUnload);
    window.addEventListener("keydown", this.handleSeekerEnter);
    window.addEventListener("keydown", this.handleGlobalMenuEscape);
    document.addEventListener("pointerdown", this.handleOutsideMenuPointerDown, true);
    this.actionPanelMedia.addEventListener("change", this.handleActionPanelViewportChange);
    this.navbarMedia.addEventListener("change", this.handleNavbarViewportChange);
    this.globalMenuLoad ??= this.loadGlobalMenu();
    void this.loadLoginSection();
    for (const name of ["LeftSideMenu", "Toolbar", "ViewLoading", "LeftSideToggle", "ApplicationName", "GlobalActions", "HeaderSpace", "LoginSection"]) {
      if (!this.runtimeOverrideRequests.has(name)) {
        this.runtimeOverrideRequests.set(name, this.loadRuntimeOverride(name));
      }
    }
    void this.openCurrentRoute();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("hashchange", this.handleRouteChange);
    window.removeEventListener("beforeunload", this.handleBeforeUnload);
    window.removeEventListener("keydown", this.handleSeekerEnter);
    window.removeEventListener("keydown", this.handleGlobalMenuEscape);
    document.removeEventListener("pointerdown", this.handleOutsideMenuPointerDown, true);
    this.actionPanelMedia.removeEventListener("change", this.handleActionPanelViewportChange);
    this.navbarMedia.removeEventListener("change", this.handleNavbarViewportChange);
    this.routeGeneration++;
    this.inactivityTimeout.stop();
    this.appliedTimeoutDescription = undefined;
    this.gridResizeObserver.disconnect();
    this.pollController?.abort();
    window.clearTimeout(this.pollTimer);
    window.clearTimeout(this.updateTimer);
    this.stateUnsubscribe?.();
    this.renderedViews.clear();
    void this.connection?.stop();
  }

  protected updated(): void {
    const description = this.viewDescription;
    if (description && description !== this.appliedTimeoutDescription) {
      this.appliedTimeoutDescription = description;
      const viewMinutes = Number(description.viewTaggedValues.TurnkeyTimeoutMinutes);
      const globalMinutes = Number(description.globalSettings.TurnkeyTimeoutMinutes);
      this.inactivityTimeout.start(viewMinutes > 0 ? viewMinutes : globalMinutes);
    }
    this.applyLoginReturnUrl();
    this.syncSidebarMemory();
    const windowHeader = this.appInfo?.WindowHeader;
    if (windowHeader && !this.activeModal && document.title !== windowHeader) {
      document.title = windowHeader;
    }
    if (this.parentScrollTop !== undefined) {
      const parentContent = this.renderRoot.querySelector<HTMLElement>("main .view-content");
      if (parentContent) {
        parentContent.scrollTop = this.parentScrollTop;
      }
      if (this.parentScrollRestoreOnce) {
        this.parentScrollTop = undefined;
        this.parentScrollRestoreOnce = false;
      }
    }
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("dialog.view-dialog");
    if (this.activeModal && dialog && !dialog.open) {
      dialog.showModal();
    } else if (!this.activeModal && dialog?.open) {
      dialog.close();
    }
    const popup = this.renderRoot.querySelector<HTMLElement>(".popup-panel");
    if (popup) {
      // Like AngularJS mdPanel: open at the click, then shift so the whole panel stays inside the viewport.
      const backdrop = popup.parentElement as HTMLElement;
      const anchorX = parseFloat(backdrop.style.getPropertyValue("--popup-x")) || 0;
      const anchorY = parseFloat(backdrop.style.getPropertyValue("--popup-y")) || 0;
      const box = popup.getBoundingClientRect();
      const centered = this.isCenteredPopup();
      // Centered by computed pixels rather than a transform, which would blur the text (same as AngularJS).
      const targetX = centered ? (window.innerWidth - box.width) / 2 : anchorX;
      const targetY = centered ? (window.innerHeight - box.height) / 2 : anchorY;
      popup.style.left = `${Math.max(0, Math.min(targetX, window.innerWidth - box.width))}px`;
      popup.style.top = `${Math.max(0, Math.min(targetY, window.innerHeight - box.height))}px`;
    }
    const descriptions = [this.viewDescription, this.activeModal?.parent.viewDescription];
    for (const description of descriptions) {
      if (description) {
        this.loadRuntimeComponents(description.controls);
      }
    }
    for (const content of this.renderRoot.querySelectorAll<HTMLElement>(".tk-data-table__content--advanced")) {
      this.gridResizeObserver.observe(content);
      this.applyGridColumnSpans(content);
    }
    if (!this.viewRenderedNotificationPending) {
      this.viewRenderedNotificationPending = true;
      void this.notifyRenderedViews().catch(error => console.error("Failed to notify rendered views", error));
    }
  }

  private async notifyRenderedViews(): Promise<void> {
    try {
      while (!await this.updateComplete) {
        // Wait for updates scheduled by the preceding render.
      }
      if (!this.isConnected) {
        return;
      }
      const current = this.viewState;
      const parent = this.activeModal?.parent;
      const visibleStates = new Set([current, parent?.viewState]);
      for (const state of this.renderedViews.keys()) {
        if (!visibleStates.has(state)) {
          this.renderedViews.delete(state);
        }
      }
      if (parent?.viewState && parent.viewReady && parent.viewDescription && !parent.appInfo?.LostContext) {
        this.notifyRenderedView(
          parent.viewState, parent.viewDescription,
          this.renderRoot.querySelector<HTMLElement>("main #viewmodelSection"), "main"
        );
      }
      if (current && this.viewReady && this.viewDescription && !this.appInfo?.LostContext
        && !this.streamRefreshVersions.has(current)) {
        const kind = this.activeModal ? (this.activeModal.action.IsPopUp ? "popup" : "modal") : "main";
        const selector = kind === "popup" ? ".popup-panel #viewmodelSection"
          : kind === "modal" ? "dialog.view-dialog #viewmodelSection" : "main #viewmodelSection";
        this.notifyRenderedView(current, this.viewDescription, this.renderRoot.querySelector<HTMLElement>(selector), kind);
      }
    } finally {
      this.viewRenderedNotificationPending = false;
    }
  }

  private notifyRenderedView(
    state: ViewState,
    description: ViewDescription,
    section: HTMLElement | null,
    kind: "main" | "modal" | "popup"
  ): void {
    if (!section || section.getAttribute("vmname") !== description.name
      || this.viewDescriptions.get(description.name) !== description) {
      return;
    }
    const controls = [...section.querySelectorAll(".tk-component, .tk-placingcontainer")];
    const previous = this.renderedViews.get(state);
    if (previous?.description === description && previous.section === section
      && previous.componentStatuses === this.runtimeComponentStatuses
      && previous.controls.length === controls.length
      && controls.every((control, index) => previous.controls[index] === control)) {
      return;
    }
    this.renderedViews.set(state, { description, section, controls, componentStatuses: this.runtimeComponentStatuses });
    this.dispatchEvent(new CustomEvent("turnkey-view-rendered", {
      bubbles: true,
      composed: true,
      detail: {
        viewName: description.name,
        vmId: state.vmId,
        rootVMClassId: state.rootId,
        kind,
        viewElement: section
      }
    }));
  }

  // GlobalCenteredPopup is an application-wide switch: set on any loaded view, all popups are centred.
  private isCenteredPopup(): boolean {
    const descriptions = [this.viewDescription, this.activeModal?.parent.viewDescription, ...this.viewDescriptions.values()];
    return descriptions.some(description => Object.entries(description?.globalSettings ?? {})
      .some(([name, value]) => name.toLowerCase() === "globalcenteredpopup" && value.toLowerCase() === "true"));
  }

  private readonly gridResizeObserver = new ResizeObserver(entries => {
    for (const entry of entries) {
      this.applyGridColumnSpans(entry.target as HTMLElement);
    }
  });

  // Mirrors AngularJS advancedTable: each column gets (available width / total colspan) * its colspan.
  // The table is absolutely positioned inside its content box (core.css), so pixel widths never feed back into the layout.
  private applyGridColumnSpans(content: HTMLElement): void {
    const columns = [...content.querySelectorAll<HTMLTableColElement>("col[data-span]")];
    if (columns.length === 0) {
      return;
    }
    const fixedWidth = [...content.querySelectorAll<HTMLTableColElement>("col:not([data-span])")]
      .reduce((sum, column) => sum + (parseFloat(getComputedStyle(column).width) || 0), 0);
    const totalSpan = columns.reduce((sum, column) => sum + Number(column.dataset.span), 0);
    // Whole pixels only, minus 1px for the collapsed table borders: a table even a fraction wider than the box toggles the scrollbars in a loop.
    const available = Math.floor(content.clientWidth - fixedWidth) - 1;
    if (totalSpan <= 0 || available <= 0) {
      return;
    }
    let assigned = 0;
    const resized = columns.some(column => column.hasAttribute("data-resized"));
    columns.forEach((column, index) => {
      const width = index === columns.length - 1
        ? available - assigned
        : Math.floor((available / totalSpan) * Number(column.dataset.span));
      assigned += width;
      // The designed width is the floor the last (expanding) column may shrink back to after manual resizing.
      column.dataset.designWidth = String(width);
      if (!resized) {
        column.style.width = `${width}px`;
      }
    });
  }

  // Enter anywhere (outside grids, text areas and buttons) triggers the seeker's search action.
  private readonly handleSeekerEnter = (event: KeyboardEvent): void => {
    if (event.key !== "Enter" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return;
    }
    const origin = event.composedPath()[0];
    if (origin instanceof HTMLElement
      && (origin.closest("table, textarea, button, a, select, dialog") || origin.isContentEditable)) {
      return;
    }
    const button = this.renderRoot.querySelector<HTMLButtonElement>(".seekeraction");
    if (!button || button.disabled || this.activeModal) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    button.focus();
    button.click();
  };

  private readonly handleBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.canPromptForUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = "";
    }
  };

  private readonly handleRouteChange = (): void => {
    if (this.canPromptForUnsavedChanges()) {
      const newHash = window.location.hash;
      const oldHash = viewRouteHash(this.route.viewName, this.route.objectId);
      if (newHash !== oldHash) {
        void this.guardedRouteChange(newHash, oldHash);
        return;
      }
    }
    this.applyRouteChange();
  };

  private async guardedRouteChange(newHash: string, oldHash: string): Promise<void> {
    let proceed = false;
    try {
      proceed = await this.saveBeforeLeaving();
    } catch (error) {
      this.showError(error);
    }
    if (proceed && window.location.hash === newHash) {
      this.applyRouteChange();
    } else if (!proceed) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${oldHash}`);
    }
  }

  private applyRouteChange(): void {
    this.cacheActiveViewSession();
    this.route = parseViewRoute(window.location.hash);
    void this.openCurrentRoute();
  }

  private async openCurrentRoute(): Promise<void> {
    const generation = ++this.routeGeneration;
    this.pollController?.abort();
    window.clearTimeout(this.pollTimer);
    this.stateUnsubscribe?.();
    this.activeModal = undefined;
    this.rowContextMenu = undefined;
    this.errorMessage = "";
    this.viewReady = false;

    const sessionKey = this.viewSessionKey(this.route.viewName, this.route.objectId);
    const cachedEntry = this.cachedViewSessions.get(sessionKey);
    if (cachedEntry && Date.now() - cachedEntry.lastUsedAt > 8 * 60 * 1000) {
      this.cachedViewSessions.delete(sessionKey);
    }
    if (cachedEntry && this.cachedViewSessions.has(sessionKey) && cachedEntry.session.viewState) {
      cachedEntry.lastUsedAt = Date.now();
      this.restoreCachedViewSession(cachedEntry.session);
      this.stateUnsubscribe = this.viewState?.subscribe(() => this.requestUpdate());
      this.requestUpdate();
      try {
        if (!this.viewDescription) {
          const description = await this.getViewDescription(this.route.viewName);
          if (generation !== this.routeGeneration) {
            return;
          }
          this.viewDescription = description;
        }
        await this.connectSignalR(generation);
        if (!await this.flushUpdates() || generation !== this.routeGeneration) {
          return;
        }
        await this.poll(generation);
      } catch (error) {
        if (generation === this.routeGeneration && !this.isAbortError(error)) {
          this.viewReady = true;
          this.showError(error);
        }
      }
      return;
    }

    const openVMClassId = `${this.route.objectId};${this.route.viewName}`;
    const stateObjectId = this.route.objectId.startsWith("$null$") ? "$null$" : this.route.objectId;
    this.viewState = new ViewState(`${stateObjectId};${this.route.viewName}`);
    this.viewDescription = this.viewDescriptions.get(this.route.viewName);
    this.viewActions = [];
    this.selectedRows = new Map();
    this.gridSorts = new Map();
    this.gridColumnWidths = new Map();
    this.pendingUpdates = new Map();
    this.appInfo = undefined;
    this.statusMessage = `Opening ${this.route.viewName}…`;
    this.requestUpdate();

    try {
      const [vmId, viewDescription] = await Promise.all([
        this.transport.openView(openVMClassId, false, this.route.userControlParentId),
        this.getViewDescription(this.route.viewName)
      ]);
      if (generation !== this.routeGeneration) {
        return;
      }

      this.viewDescription = viewDescription;
      this.actionPanelOpen = !this.mobileViewport && (this.syncedSidebarMemory ?? true);
      this.viewState.vmId = vmId;
      await this.updateComplete;
      this.stateUnsubscribe = this.viewState.subscribe(() => this.requestUpdate());
      await this.connectSignalR(generation);
      await this.poll(generation);
    } catch (error) {
      if (generation === this.routeGeneration && !this.isAbortError(error)) {
        this.showError(error);
      }
    }
  }

  private viewSessionKey(viewName: string, rootObjectId: string): string {
    return `${viewName};${rootObjectId}`;
  }

  private cacheActiveViewSession(): void {
    if (!this.viewState || this.activeModal) {
      return;
    }
    this.stateUnsubscribe?.();
    this.stateUnsubscribe = undefined;
    this.storeCurrentViewSession();
  }

  private storeCurrentViewSession(): void {
    if (!this.viewState || this.activeModal) {
      return;
    }
    const session = this.captureViewSession();
    const { stateUnsubscribe: _stateUnsubscribe, activeModal: _activeModal, ...cachedSession } = session;
    if (cachedSession.viewDescription !== this.viewDescriptions.get(session.route.viewName)) {
      cachedSession.viewDescription = undefined;
    }
    this.cachedViewSessions.set(
      this.viewSessionKey(session.route.viewName, session.route.objectId),
      { session: cachedSession, lastUsedAt: Date.now() }
    );
    for (const [key, entry] of this.cachedViewSessions) {
      if (Date.now() - entry.lastUsedAt > 8 * 60 * 1000) {
        this.cachedViewSessions.delete(key);
      }
    }
  }

  private restoreCachedViewSession(session: CachedViewSession): void {
    this.viewReady = session.viewReady;
    this.viewState = session.viewState;
    this.viewDescription = session.viewDescription;
    this.appInfo = session.appInfo;
    this.viewActions = session.viewActions;
    this.selectedRows = session.selectedRows;
    this.gridSorts = session.gridSorts;
    this.gridColumnWidths = session.gridColumnWidths;
    this.statusMessage = session.statusMessage;
    this.errorMessage = session.errorMessage;
    this.pendingUpdates = session.pendingUpdates;
  }

  private async getViewDescription(viewName: string): Promise<ViewDescription> {
    const cached = this.viewDescriptions.get(viewName);
    if (cached) {
      return cached;
    }
    const inFlight = this.viewDescriptionRequests.get(viewName);
    if (inFlight) {
      return inFlight;
    }

    const version = this.metadataVersion;
    const request = Promise.all([
      this.transport.getViewMeta(viewName),
      // The Blazor meta endpoint omits <gs> global settings; the classic ViewMeta endpoint (used by AngularJS) carries them.
      this.transport.getViewGlobalSettings(viewName).then(text => {
        const settings: Record<string, string> = {};
        const tags: Record<string, string> = {};
        const meta = new DOMParser().parseFromString(text, "text/xml");
        for (const gs of meta.querySelectorAll("root > gs")) {
          settings[gs.getAttribute("name") ?? ""] = gs.getAttribute("value") ?? "";
        }
        for (const tv of meta.querySelectorAll("root > tv")) {
          tags[tv.getAttribute("name") ?? ""] = tv.getAttribute("value") ?? "";
        }
        return { settings, tags };
      }).catch(error => {
        console.error("Failed to load Turnkey view settings", error);
        return { settings: {} as Record<string, string>, tags: {} as Record<string, string> };
      })
    ])
      .then(([xml, { settings, tags }]) => {
        if (version !== this.metadataVersion) {
          return this.getViewDescription(viewName);
        }
        const parsed = parseViewDescription(xml, viewName);
        const description = {
          ...parsed,
          globalSettings: { ...settings, ...parsed.globalSettings },
          viewTaggedValues: { ...tags, ...parsed.viewTaggedValues }
        };
        this.viewDescriptions.set(viewName, description);
        return description;
      })
      .catch(error => {
        if (version !== this.metadataVersion) {
          return this.getViewDescription(viewName);
        }
        throw error;
      })
      .finally(() => {
        if (this.viewDescriptionRequests.get(viewName) === request) {
          this.viewDescriptionRequests.delete(viewName);
        }
      });
    this.viewDescriptionRequests.set(viewName, request);
    return request;
  }

  private async connectSignalR(generation: number): Promise<void> {
    if (!this.connection) {
      this.connection = new HubConnectionBuilder()
        .withUrl(new URL("../ClientPushHub", document.baseURI).toString())
        .withAutomaticReconnect()
        .configureLogging(LogLevel.Warning)
        .build();
      this.connection.on("pullNowWeGotNews", () => {
        void this.poll(this.routeGeneration);
      });
      this.connection.on("invalidateMetadata", () => {
        this.invalidateMetadata();
      });
      this.connection.onreconnected(() => {
        this.updateModelStylesheet();
        void this.poll(this.routeGeneration);
      });
      this.connection.onclose(error => {
        if (error) {
          console.error("Turnkey SignalR connection closed", error);
        }
      });
    }
    if (generation !== this.routeGeneration || this.connection.state !== "Disconnected") {
      return;
    }

    try {
      await this.connection.start();
      if (generation === this.routeGeneration) {
        this.updateModelStylesheet();
      }
    } catch (error) {
      console.error("Turnkey SignalR connection failed; polling will continue", error);
      window.setTimeout(() => {
        if (generation === this.routeGeneration) {
          void this.connectSignalR(generation);
        }
      }, 5000);
    }
  }

  private invalidateMetadata(pollNow = true): void {
    const version = ++this.metadataVersion;
    this.viewDescriptions.clear();
    this.viewDescriptionRequests.clear();
    for (const [key, entry] of this.cachedViewSessions) {
      if (entry.session.viewState) {
        this.streamRefreshVersions.set(entry.session.viewState, version);
      }
      this.cachedViewSessions.set(key, {
        ...entry,
        session: { ...entry.session, viewDescription: undefined }
      });
    }
    const parent = this.activeModal?.parent;
    if (parent?.viewState) {
      this.streamRefreshVersions.set(parent.viewState, version);
      void this.refreshViewDescription(parent.route.viewName, parent.viewState, parent);
    }
    const state = this.viewState;
    if (state) {
      this.streamRefreshVersions.set(state, version);
      void this.refreshViewDescription(this.route.viewName, state);
      if (state.vmId && pollNow) {
        void this.poll(this.routeGeneration);
      }
    }
    this.globalMenuLoad = this.loadGlobalMenu();
    this.updateModelStylesheet();
  }

  private async refreshViewDescription(
    viewName: string,
    state: ViewState,
    parent?: ViewSessionSnapshot
  ): Promise<void> {
    try {
      const description = await this.getViewDescription(viewName);
      if (parent && this.activeModal?.parent === parent) {
        parent.viewDescription = description;
        this.requestUpdate();
      } else if (this.viewState === state && this.route.viewName === viewName) {
        this.viewDescription = description;
      }
    } catch (error) {
      this.showError(error);
    }
  }

  private modelStylesheetUrl(): string {
    const stylesheetUrl = new URL("StylesInModelCss", document.baseURI);
    stylesheetUrl.searchParams.set(
      "unique",
      this.connection?.connectionId ?? "session"
    );
    if (this.metadataVersion > 0) {
      stylesheetUrl.searchParams.set("metadataVersion", String(this.metadataVersion));
    }
    return stylesheetUrl.toString();
  }

  private updateModelStylesheet(): void {
    const href = this.modelStylesheetUrl();
    let link = document.head.querySelector<HTMLLinkElement>('link[data-lit-model-styles]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "stylesheet";
      link.dataset.litModelStyles = "";
      document.head.append(link);
      link.addEventListener("error", () => {
        console.error(`Failed to load model stylesheet "${link?.href ?? href}".`);
      });
    }
    if (link.href !== href) {
      link.href = href;
    }
    this.requestUpdate();
  }

  private pollRun?: { generation: number; promise: Promise<void> };
  private dataVersion = 0;
  private dataWaiters = new Set<() => void>();

  // Resolves when a poll delivers something other than AppInfo, or after the timeout (an action that changes nothing).
  private waitForData(sinceVersion: number, timeoutMs = 8000): Promise<void> {
    if (this.dataVersion !== sinceVersion) {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      const done = () => {
        window.clearTimeout(timer);
        this.dataWaiters.delete(done);
        resolve();
      };
      const timer = window.setTimeout(done, timeoutMs);
      this.dataWaiters.add(done);
    });
  }
  private pollQueued = false;

  // Overlapping requests are coalesced so a large in-flight response is never aborted by a push or flush.
  private poll(generation: number): Promise<void> {
    if (this.pollRun && this.pollRun.generation === generation) {
      this.pollQueued = true;
      return this.pollRun.promise;
    }
    this.pollController?.abort();
    this.pollQueued = false;
    const run = { generation, promise: Promise.resolve() };
    run.promise = (async () => {
      try {
        do {
          this.pollQueued = false;
          await this.pollOnce(generation);
        } while (this.pollQueued && generation === this.routeGeneration);
      } finally {
        if (this.pollRun === run) {
          this.pollRun = undefined;
        }
      }
    })();
    this.pollRun = run;
    return run.promise;
  }

  private async pollOnce(generation: number): Promise<void> {
    const state = this.viewState;
    if (!state || generation !== this.routeGeneration) {
      return;
    }
    window.clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
    const controller = new AbortController();
    this.pollController = controller;
    const refreshVersion = this.streamRefreshVersions.get(state);
    if (refreshVersion !== undefined) {
      this.rememberRefreshPendingValues(state);
    }

    try {
      if (this.contextsToReopen.has(state)) {
        const vmId = await this.transport.openView(state.rootId, false, this.route.userControlParentId);
        if (generation !== this.routeGeneration || state !== this.viewState) {
          return;
        }
        state.vmId = vmId;
        for (const [key, command] of this.pendingUpdates) {
          this.pendingUpdates.set(key, { ...command, VMId: vmId });
        }
        if (this.activeModal) {
          this.activeModal = { ...this.activeModal, modalVMId: vmId };
        }
        this.contextsToReopen.delete(state);
      }
      const clientId = this.connection?.connectionId ?? "";
      const commands = await this.transport.pollView(state.vmId, refreshVersion === undefined ? state.cursor : 0, clientId, controller.signal);
      if (generation !== this.routeGeneration || state !== this.viewState) {
        return;
      }
      if (commands.some(command => command.CType === "ServerUpdateCommand_AppInfo" && command.LostContext === true)) {
        this.invalidateMetadata(false);
        this.contextsToReopen.add(state);
        if (!this.recoveringContexts.has(state)) {
          this.recoveringContexts.add(state);
          this.pollQueued = true;
        } else {
          this.pollQueued = false;
          this.reportError("The Turnkey view context is unavailable. Retrying automatically…");
          this.pollTimer = window.setTimeout(() => void this.poll(generation), 5000);
        }
        return;
      }
      this.recoveringContexts.delete(state);
      if (refreshVersion !== undefined) {
        this.rememberRefreshPendingValues(state);
        state.applyServerCommands(commands, true);
        this.viewActions = [];
        this.dataErrors = new Map([...this.dataErrors].filter(([key]) => !key.startsWith(`${state.vmId}:`)));
        if (this.streamRefreshVersions.get(state) === refreshVersion) {
          this.streamRefreshVersions.delete(state);
        }
      } else {
        state.applyServerCommands(commands);
      }
      const pendingValues = this.refreshPendingValues.get(state);
      if (pendingValues) {
        for (const [key, pending] of pendingValues) {
          if (state.getObject(pending.vmClassId)) {
            state.setAttributeLocally(pending.vmClassId, pending.attribute, pending.value);
            pendingValues.delete(key);
          }
        }
        if (pendingValues.size === 0) {
          this.refreshPendingValues.delete(state);
        }
      }
      // Data, or an AppInfo reporting an idle server (long callback, nothing queued), means the action has settled.
      const settled = commands.some(command => {
        if (command.CType !== "ServerUpdateCommand_AppInfo") {
          return false;
        }
        const info = command as unknown as { SuggestCallbackInSecs?: number; MarkersForActionsRunning?: number; AsyncQueueCount?: number };
        return (info.SuggestCallbackInSecs ?? 0) > 1 && !info.MarkersForActionsRunning && !info.AsyncQueueCount;
      });
      if (settled) {
        this.dataVersion++;
        for (const wake of [...this.dataWaiters]) {
          wake();
        }
      }
      for (const command of commands) {
        try {
          if (command.CType === "ServerUpdateCommand_AppInfo") {
            this.appInfo = this.readAppInfo(command);
            this.updateGlobalActionStatus(this.appInfo);
          } else if (isServerActionCommand(command)) {
            this.upsertViewAction(command);
          } else if (command.CType === "ServerUpdateCommand_DataError") {
            this.applyDataError(state.vmId, command as unknown as { Target: string; Message: string });
          } else if (isServerActionRemoveCommand(command)) {
            this.removeViewAction(command);
          }
        } catch (commandError) {
          console.error("Skipped server command", command, commandError);
        }
      }
      this.viewReady = true;
      for (const command of commands) {
        const downloadUrl = (command as { DownloadUrl?: string }).DownloadUrl;
        if (command.CType === "ServerUpdateCommand_ReportReadyForDownload" && downloadUrl) {
          window.open(downloadUrl, "_blank");
        }
      }
      void this.copyClipboardVariable();
      const modalClose = commands.find(
        (command): command is ModalCodeCloseCommand => command.CType === "ServerUpdateCommand_ModalCodeClose"
      );
      if (modalClose && this.activeModal) {
        void this.closeModal(modalClose.IsClosePopup || modalClose.IsCloseWithOk);
        return;
      }
      const navigate = commands.find(isNavigateCommand);
      if (navigate) {
        const inApp = navigate.TargetIsInAppAndAngular && !navigate.IsModal && !navigate.IsPopUp && !navigate.NewTab;
        if (inApp && this.canPromptForUnsavedChanges()) {
          this.pollTimer = undefined;
          void this.navigateAfterSavePrompt(navigate, generation);
          return;
        }
        if (this.openServerRequestedModal(navigate, state.root.className)) {
          return;
        }
        if (this.handleServerNavigation(navigate)) {
          return;
        }
      }
      this.errorMessage = "";
      this.viewReady = true;
      this.statusMessage = this.appInfo?.ServerStatus || "Connected to Turnkey";
      this.storeCurrentViewSession();
      const delaySeconds = this.appInfo?.SuggestCallbackInSecs;
      const serverDelay = delaySeconds === undefined || delaySeconds < 0 ? 5000 : delaySeconds * 1000;
      const delay = this.connection?.state === "Connected" ? serverDelay : Math.min(serverDelay, 5000);
      this.pollTimer = window.setTimeout(() => void this.poll(generation), Math.max(delay, 1000));
    } catch (error) {
      if (generation === this.routeGeneration && !this.isAbortError(error)) {
        this.reportError(error instanceof Error ? error.message : String(error));
        this.pollTimer = window.setTimeout(() => void this.poll(generation), 5000);
      }
    }
  }

  private rememberRefreshPendingValues(state: ViewState): void {
    const values = this.refreshPendingValues.get(state) ?? new Map();
    for (const [key, command] of this.pendingUpdates) {
      const value = state.getObject(command.VMClassId)?.attributes[command.Attribute];
      if (value !== undefined && isVmValue(value)) {
        values.set(key, { vmClassId: command.VMClassId, attribute: command.Attribute, value });
      }
    }
    if (values.size > 0) {
      this.refreshPendingValues.set(state, values);
    }
  }

  private queueUpdate(vmClassId: string, attribute: string, value: VmValue): void {
    if (!this.viewState) {
      return;
    }
    try {
      const instanceId = this.appInfo?.InstanceId ?? -1;
      const command = this.viewState.setAttribute(vmClassId, attribute, value, instanceId);
      this.pendingUpdates.set(`${vmClassId}:${attribute}`, command);
      window.clearTimeout(this.updateTimer);
      this.updateTimer = window.setTimeout(() => void this.flushUpdates(), 250);
    } catch (error) {
      this.showError(error);
    }
  }

  private async setObjectAttribute(vmClassId: string, attribute: string, value: VmValue): Promise<void> {
    const state = this.viewState;
    if (!state?.getObject(vmClassId)) {
      throw new Error(`Cannot update missing view-model object "${vmClassId}".`);
    }
    if (!await this.flushUpdates()) {
      throw new Error("Could not send pending view-model updates.");
    }

    let command: ReturnType<ViewState["setAttribute"]>;
    try {
      command = state.setAttribute(
        vmClassId,
        attribute,
        value,
        this.appInfo?.InstanceId ?? -1
      );
    } catch (error) {
      this.showError(error);
      throw error;
    }
    this.pendingUpdates.set(`${vmClassId}:${attribute}`, command);
    if (!await this.flushUpdates()) {
      throw new Error(`Could not update "${attribute}" on "${state.getObject(vmClassId)?.className ?? vmClassId}".`);
    }
  }

  private async flushUpdates(): Promise<boolean> {
    if (this.pendingUpdates.size === 0) {
      return true;
    }
    const commands = [...this.pendingUpdates.values()];
    this.pendingUpdates.clear();
    try {
      await this.transport.sendUpdates(commands);
      await this.poll(this.routeGeneration);
      return true;
    } catch (error) {
      for (const command of commands) {
        this.pendingUpdates.set(`${command.VMClassId}:${command.Attribute}`, command);
      }
      this.showError(error);
      window.clearTimeout(this.updateTimer);
      this.updateTimer = window.setTimeout(() => void this.flushUpdates(), 5000);
      return false;
    }
  }

  private confirmAction(action: ServerActionCommand | undefined): Promise<boolean> {
    const question = action?.AreYouSureQuestion;
    if (!action || typeof question !== "string" || question.trim() === "") {
      return Promise.resolve(true);
    }
    return this.showConfirmDialog(
      question,
      action.AreYouSureExecuteVerb?.trim() || "Ok",
      action.AreYouSureCancelVerb?.trim() || "Cancel"
    );
  }

  private canPromptForUnsavedChanges(): boolean {
    return this.appInfo?.IsDirty === true && !this.route.userControlParentId;
  }

  // Asks to save pending changes; resolves true when navigation may continue.
  private async saveBeforeLeaving(): Promise<boolean> {
    if (!await this.flushUpdates()) {
      return false;
    }
    if (!this.canPromptForUnsavedChanges()) {
      return true;
    }
    if (!await this.showConfirmDialog("You have unsaved changes.", "Save and continue", "Cancel")) {
      return false;
    }
    await this.executeViewAction("GLOBAL", "Save");
    for (let attempt = 0; attempt < 25 && this.appInfo?.IsDirty === true; attempt++) {
      await new Promise(resolve => window.setTimeout(resolve, 200));
    }
    return this.appInfo?.IsDirty !== true;
  }

  private async navigateAfterSavePrompt(command: NavigateCommand, generation: number): Promise<void> {
    try {
      if (await this.saveBeforeLeaving()) {
        this.handleServerNavigation(command);
        return;
      }
    } catch (error) {
      this.showError(error);
    }
    if (generation === this.routeGeneration && this.pollTimer === undefined) {
      this.pollTimer = window.setTimeout(() => void this.poll(generation), 1000);
    }
  }

  private showConfirmDialog(question: string, okText: string, cancelText: string): Promise<boolean> {
    return new Promise(resolve => {
      const dialog = document.createElement("dialog");
      dialog.className = "confirm-dialog";
      dialog.setAttribute("aria-label", "Confirm");
      const text = document.createElement("p");
      text.textContent = question;
      text.style.margin = "0";
      const buttons = document.createElement("div");
      buttons.className = "modal-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = cancelText;
      const ok = document.createElement("button");
      ok.type = "submit";
      ok.textContent = okText;
      buttons.append(cancel, ok);
      dialog.append(text, buttons);
      dialog.style.width = "min(28rem, calc(100vw - 2rem))";
      let settled = false;
      const finish = (result: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        if (dialog.open) {
          dialog.close();
        }
        dialog.remove();
        resolve(result);
      };
      cancel.addEventListener("click", () => finish(false));
      ok.addEventListener("click", () => finish(true));
      dialog.addEventListener("close", () => finish(false));
      this.renderRoot.append(dialog);
      dialog.showModal();
      ok.focus();
    });
  }

  // Temporary snackbar like the Angular and Blazor clients; one at a time, autohides after 2 seconds.
  private notificationElement?: HTMLElement;
  private notificationTimer?: number;

  private notify(message: string, icon?: string, durationMs = 2000): void {
    window.clearTimeout(this.notificationTimer);
    this.notificationElement?.remove();
    const element = document.createElement("div");
    element.setAttribute("popover", "manual");
    element.setAttribute("role", "status");
    element.setAttribute("aria-live", "polite");
    element.className = "tk-snackbar tk-snackbar--centered tk-snackbar--open";
    const surface = document.createElement("div");
    surface.className = "tk-snackbar__surface";
    const label = document.createElement("div");
    label.className = "tk-snackbar__label";
    if (icon) {
      const glyph = document.createElement("span");
      glyph.className = "mi";
      glyph.setAttribute("aria-hidden", "true");
      glyph.textContent = icon;
      label.append(glyph);
    }
    label.append(document.createTextNode(message));
    surface.append(label);
    element.append(surface);
    this.renderRoot.append(element);
    this.notificationElement = element;
    try {
      (element as HTMLElement & { showPopover?: () => void }).showPopover?.();
    } catch {
      // Popover API unavailable; the fixed positioning still shows the notification.
    }
    this.notificationTimer = window.setTimeout(() => {
      element.remove();
      if (this.notificationElement === element) {
        this.notificationElement = undefined;
      }
    }, durationMs);
  }

  private async notifyAfterAction(vmClassName: string, actionName: string): Promise<void> {
    if (vmClassName !== "GLOBAL" || this.errorMessage) {
      return;
    }
    if (actionName === "Save" || actionName === "**EXTRASAVEANDKEEPOPEN") {
      for (let attempt = 0; attempt < 25 && this.appInfo?.IsDirty === true; attempt++) {
        await new Promise(resolve => window.setTimeout(resolve, 200));
      }
      if (this.appInfo?.IsDirty !== true && !this.errorMessage) {
        this.notify("Changes saved", "save");
      }
    } else if (actionName === "Undo") {
      this.notify("Changes undone", "undo");
    } else if (actionName === "Redo") {
      this.notify("Changes redone", "redo");
    }
  }

  private async executeViewAction(vmClassName: string, actionName: string, event?: MouseEvent): Promise<boolean> {
    const state = this.viewState;
    if (!state || this.executingActions.has(`${vmClassName}:${actionName}`)) {
      return false;
    }
    const confirmable = this.viewActions.find(candidate =>
      candidate.VMClassName === vmClassName && candidate.Action === actionName
    );
    if (!await this.confirmAction(confirmable)) {
      return false;
    }
    const clickPosition = event && (event.clientX > 0 || event.clientY > 0)
      ? { x: event.clientX, y: event.clientY }
      : this.lastPopupClickPosition;

    const actionKey = `${vmClassName}:${actionName}`;
    const generation = this.routeGeneration;
    this.executingActions.add(actionKey);
    this.requestUpdate();
    try {
      window.clearTimeout(this.updateTimer);
      const updatesSent = await this.flushUpdates();
      if (!updatesSent || generation !== this.routeGeneration) {
        return false;
      }
      const action = this.viewActions.find(candidate =>
        candidate.VMClassName === vmClassName && candidate.Action === actionName
      );
      if (action?.IsModal || action?.IsPopUp) {
        await this.openModalForAction(
          action,
          this.currentActionContextId(vmClassName),
          action.IsPopUp ? clickPosition : undefined
        );
        return true;
      }
      const dataBefore = this.dataVersion;
      await this.transport.executeAction({
        VMId: state.vmId,
        VMClassName: vmClassName,
        Action: actionName,
        ClientIdForNavigationVerification: this.connection?.connectionId ?? ""
      });
      await this.poll(generation);
      // Keep the button disabled until the result (e.g. search hits) has arrived, not just until the request returned.
      await this.waitForData(dataBefore);
      void this.notifyAfterAction(vmClassName, actionName);
      return true;
    } catch (error) {
      this.showError(error);
      return false;
    } finally {
      this.executingActions.delete(actionKey);
      this.requestUpdate();
    }
  }

  private async executeSeekerMoreAction(actionId: string): Promise<void> {
    const state = this.viewState;
    if (!state) {
      return;
    }
    const generation = this.routeGeneration;
    try {
      window.clearTimeout(this.updateTimer);
      if (!await this.flushUpdates() || generation !== this.routeGeneration) {
        return;
      }
      if (actionId === "export") {
        await this.transport.exportAsTabSeparated(state.vmId);
        this.notify("Export file ordered", "attach_file");
      } else if (actionId === "import") {
        await this.transport.importFromText(state.vmId, await navigator.clipboard.readText());
        this.notify("Import in progress", "content_copy");
      }
      await this.poll(generation);
    } catch (error) {
      this.showError(error);
    }
  }

  private async copyClipboardVariable(): Promise<void> {
    const state = this.viewState;
    const variables = state && state.getReference(state.root.attributes.VM_Variables);
    const text = variables?.attributes.vClipbookData;
    if (!variables || typeof text !== "string" || text === "") {
      return;
    }
    this.queueUpdate(variables.vmClassId, "vClipbookData", "");
    try {
      await navigator.clipboard.writeText(text);
      this.notify("Added to clipboard", "content_copy");
    } catch (error) {
      this.showError(error);
    }
  }

  private async executeRowAction(
    action: ServerActionCommand,
    rowVMClassId: string,
    event?: MouseEvent
  ): Promise<boolean> {
    const state = this.viewState;
    const row = state?.getObject(rowVMClassId);
    if (!state || !row || !action.Enable) {
      return false;
    }
    if (!await this.confirmAction(action)) {
      return false;
    }
    const clickPosition = event && (event.clientX > 0 || event.clientY > 0)
      ? { x: event.clientX, y: event.clientY }
      : this.lastPopupClickPosition;

    const actionKey = `${action.VMClassName}:${action.Action}:${rowVMClassId}`;
    if (this.executingActions.has(actionKey)) {
      return false;
    }
    const generation = this.routeGeneration;
    this.executingActions.add(actionKey);
    this.requestUpdate();
    try {
      window.clearTimeout(this.updateTimer);
      const updatesSent = await this.flushUpdates();
      if (!updatesSent || generation !== this.routeGeneration) {
        return false;
      }
      if (action.IsModal || action.IsPopUp) {
        await this.openModalForAction(action, row.id, action.IsPopUp ? clickPosition : undefined);
        return true;
      }
      await this.transport.executeRowAction({
        VMId: state.vmId,
        VMClassId: rowVMClassId,
        Action: action.Action,
        ClientIdForNavigationVerification: this.connection?.connectionId ?? ""
      });
      await this.poll(generation);
      return true;
    } catch (error) {
      this.showError(error);
      return false;
    } finally {
      this.executingActions.delete(actionKey);
      this.requestUpdate();
    }
  }

  private currentActionContextId(vmClassName: string): string {
    const state = this.viewState;
    const variables = state?.getReference(state.root.attributes.VM_Variables);
    const currentExternalId = variables?.attributes[`vCurrent_${vmClassName}_AsExternalId`];
    if (typeof currentExternalId === "string" && currentExternalId !== "") {
      return currentExternalId;
    }
    return state?.getCurrentObject(vmClassName)?.id ?? state?.root.id ?? "$null$";
  }

  private captureViewSession(): ViewSessionSnapshot {
    return {
      route: this.route,
      viewReady: this.viewReady,
      viewState: this.viewState,
      viewDescription: this.viewDescription,
      appInfo: this.appInfo,
      viewActions: this.viewActions,
      selectedRows: this.selectedRows,
      gridSorts: this.gridSorts,
      gridColumnWidths: this.gridColumnWidths,
      statusMessage: this.statusMessage,
      errorMessage: this.errorMessage,
      pendingUpdates: this.pendingUpdates,
      stateUnsubscribe: this.stateUnsubscribe,
      activeModal: this.activeModal
    };
  }

  private restoreViewSession(session: ViewSessionSnapshot): void {
    this.route = session.route;
    this.viewReady = session.viewReady;
    this.viewState = session.viewState;
    this.viewDescription = session.viewDescription;
    this.appInfo = session.appInfo;
    this.viewActions = session.viewActions;
    this.selectedRows = session.selectedRows;
    this.gridSorts = session.gridSorts;
    this.gridColumnWidths = session.gridColumnWidths;
    this.statusMessage = session.statusMessage;
    this.errorMessage = session.errorMessage;
    this.pendingUpdates = session.pendingUpdates;
    this.stateUnsubscribe = session.stateUnsubscribe;
    this.activeModal = session.activeModal;
  }

  private async openModalForAction(
    action: ServerActionCommand,
    actionContextId: string,
    popupPosition?: { readonly x: number; readonly y: number }
  ): Promise<void> {
    const parentState = this.viewState;
    if (!parentState || !action.View) {
      throw new Error(`Turnkey modal action ${action.Action} has no destination view`);
    }

    const generation = this.routeGeneration;
    const parent = this.captureViewSession();
    // The parent view is re-created under the popup, so remember where it was scrolled.
    this.parentScrollTop = this.renderRoot.querySelector<HTMLElement>("main .view-content")?.scrollTop;
    this.pollController?.abort();
    this.pollController = undefined;
    window.clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
    this.stateUnsubscribe = undefined;
    this.statusMessage = `Opening ${action.View}…`;
    this.errorMessage = "";
    this.requestUpdate();

    try {
      const modalRootId = await this.transport.openModal(
        parentState.root.vmClassId,
        actionContextId,
        action.VMClassName,
        action.Action
      );
      if (generation !== this.routeGeneration) {
        return;
      }

      const modalRoute = parseViewRoute(viewRouteHash(action.View, modalRootId));
      const modalRootVMClassId = `${modalRootId};${action.View}`;
      const [modalVMId, viewDescription] = await Promise.all([
        this.transport.openView(modalRootVMClassId, false),
        this.getViewDescription(action.View)
      ]);
      if (generation !== this.routeGeneration) {
        return;
      }

      this.route = modalRoute;
      this.viewReady = false;
      this.viewState = new ViewState(modalRootVMClassId, modalVMId);
      this.viewDescription = viewDescription;
      this.viewActions = [];
      this.selectedRows = new Map();
      this.gridSorts = new Map();
      this.gridColumnWidths = new Map();
      this.rowContextMenu = undefined;
      this.appInfo = undefined;
      this.pendingUpdates = new Map();
      this.statusMessage = `Opening ${action.View}…`;
      this.stateUnsubscribe = this.viewState.subscribe(() => this.requestUpdate());
      this.activeModal = { action, actionContextId, parent, modalVMId, popupPosition };
      if (parent.viewState && this.streamRefreshVersions.has(parent.viewState)) {
        void this.refreshViewDescription(parent.route.viewName, parent.viewState, parent);
      }
      await this.updateComplete;
      await this.connectSignalR(generation);
      await this.poll(generation);
    } catch (error) {
      if (generation === this.routeGeneration) {
        this.restoreViewSession(parent);
        this.showError(error);
        await this.poll(generation);
      }
    }
  }

  private async closeModal(closedWithOk: boolean): Promise<void> {
    const modal = this.activeModal;
    if (!modal || this.closingModal === modal) {
      return;
    }
    if (!closedWithOk && !modal.action.IsPopUp && this.appInfo?.IsDirty
      && !window.confirm("Are you sure you want to cancel changes?")) {
      return;
    }

    this.closingModal = modal;
    const generation = this.routeGeneration;
    try {
      window.clearTimeout(this.updateTimer);
      const updatesSent = await this.flushUpdates();
      if (!updatesSent || generation !== this.routeGeneration || this.activeModal !== modal) {
        return;
      }

      const parentState = modal.parent.viewState;
      if (!parentState) {
        throw new Error("Cannot close modal because its parent Turnkey view state is missing");
      }
      await this.transport.closeModal(
        parentState.vmId,
        closedWithOk,
        modal.action.Action,
        modal.modalVMId,
        modal.actionContextId
      );
      if (generation !== this.routeGeneration || this.activeModal !== modal) {
        return;
      }
      this.pollController?.abort();
      this.pollController = undefined;
      window.clearTimeout(this.pollTimer);
      this.pollTimer = undefined;
      this.stateUnsubscribe?.();
      this.restoreViewSession(modal.parent);
      if (this.viewState && this.viewDescription !== this.viewDescriptions.get(this.route.viewName)) {
        this.viewDescription = undefined;
        void this.refreshViewDescription(this.route.viewName, this.viewState);
      }
      this.parentScrollRestoreOnce = true;
      await this.poll(generation);
    } catch (error) {
      this.showError(error);
    } finally {
      if (this.closingModal === modal) {
        this.closingModal = undefined;
      }
    }
  }

  // The server decides at run time that an action (e.g. ExportOutbox) ends in a modal, so the action itself is not flagged IsModal.
  private openServerRequestedModal(command: NavigateCommand, rootClassName: string): boolean {
    // A Url on an in-app view navigation (e.g. "mvc/ArticleCheckout/<id>") is the legacy link; the modal still opens in-app.
    const externalUrl = command.Url && !(command.TargetIsInAppAndAngular && command.View);
    if (!(command.IsModal || command.IsPopUp) || externalUrl || this.activeModal || !command.ActionName) {
      return false;
    }
    const targetClientId = command.ClientIdForNavigationVerification;
    if (targetClientId && targetClientId !== (this.connection?.connectionId ?? "") && targetClientId !== "AccessDenied") {
      return false;
    }
    const action = {
      CType: "ServerUpdateCommand_Action",
      MNo: command.MNo,
      VMClassName: rootClassName,
      Action: command.ActionName,
      Enable: true,
      Presentation: command.View,
      SortKey: "",
      ActionRenderPosition: "",
      View: command.View,
      IsModal: command.IsModal,
      IsPopUp: command.IsPopUp
    } as ServerActionCommand;
    // Not awaited: openModalForAction polls, and this runs inside the poll that is still in flight.
    void this.openModalForAction(action, command.Id, command.IsPopUp ? this.lastPopupClickPosition : undefined);
    return true;
  }

  private handleServerNavigation(command: NavigateCommand): boolean {
    const clientId = this.connection?.connectionId ?? "";
    const targetClientId = command.ClientIdForNavigationVerification;
    if (targetClientId && targetClientId !== clientId && targetClientId !== "AccessDenied") {
      return false;
    }

    if (command.TargetIsInAppAndAngular && !command.IsModal && !command.IsPopUp) {
      const destination = `${window.location.pathname}${viewRouteHash(command.View, command.Id)}`;
      if (command.NewTab) {
        window.open(destination, "_blank", "noopener");
      } else {
        window.location.hash = viewRouteHash(command.View, command.Id);
      }
      return true;
    }

    if (command.Url) {
      // Server URLs are relative to the Turnkey root, not to this client's sub-path.
      const target = new URL(command.Url, new URL("../", document.baseURI));
      if (/\/account\/login$/i.test(target.pathname)) {
        target.searchParams.delete("returnURL");
        target.searchParams.set("ReturnUrl", `${window.location.pathname}${window.location.hash}`);
      }
      if (command.NewTab || command.IsModal || command.IsPopUp) {
        window.open(target.toString(), "_blank", "noopener");
      } else {
        window.location.assign(target.toString());
      }
      return true;
    }

    if (command.IsModal || command.IsPopUp) {
      throw new Error(`Turnkey requested unsupported ${command.IsModal ? "modal" : "popup"} navigation`);
    }
    throw new TypeError("Turnkey navigation command has no URL for this client");
  }

  private readAppInfo(command: ServerUpdateCommand): AppInfo {
    const instanceId = command.InstanceId;
    const suggestedDelay = command.SuggestCallbackInSecs;
    const lostContext = command.LostContext;
    if (typeof instanceId !== "number" || typeof suggestedDelay !== "number" || typeof lostContext !== "boolean") {
      throw new TypeError("Turnkey AppInfo command is missing required session fields");
    }
    return {
      InstanceId: instanceId,
      SuggestCallbackInSecs: suggestedDelay,
      IsDirty: typeof command.IsDirty === "boolean" ? command.IsDirty : undefined,
      LostContext: lostContext,
      ServerStatus: typeof command.ServerStatus === "string" ? command.ServerStatus : undefined,
      WindowHeader: typeof command.WindowHeader === "string" ? command.WindowHeader : undefined,
      GlobalActionEorVName: this.readOptionalStringArray(command.GlobalActionEorVName),
      GlobalActionEorVEnable: this.readOptionalBooleanArray(command.GlobalActionEorVEnable),
      GlobalActionEorVVisible: this.readOptionalBooleanArray(command.GlobalActionEorVVisible)
    };
  }

  private readOptionalStringArray(value: unknown): string[] | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (!Array.isArray(value) || value.some(item => typeof item !== "string")) {
      throw new TypeError("Turnkey AppInfo contains an invalid global action name list");
    }
    return value;
  }

  private readOptionalBooleanArray(value: unknown): boolean[] | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (!Array.isArray(value)) {
      throw new TypeError("Turnkey AppInfo contains an invalid global action state list");
    }
    if (value.every(item => typeof item === "boolean")) {
      return value;
    }
    if (value.every(item => item === 0 || item === 1)) {
      return value.map(item => item === 1);
    }
    throw new TypeError("Turnkey AppInfo contains an invalid global action state list");
  }

  private updateGlobalActionStatus(info: AppInfo): void {
    const names = info.GlobalActionEorVName;
    const enabled = info.GlobalActionEorVEnable;
    const visible = info.GlobalActionEorVVisible;
    if (names === null || names === undefined || names.length === 0) {
      return;
    }
    if (!enabled || !visible || enabled.length !== names.length || visible.length !== names.length) {
      throw new TypeError("Turnkey AppInfo global action state arrays have different lengths");
    }
    names.forEach((name, index) => {
      this.globalActionStatus.set(name, { enabled: enabled[index], visible: visible[index] });
    });
  }

  private applyDataError(vmId: string, command: { Target: string; Message: string }): void {
    const messages = (command.Message ?? "").split("\n").filter(message => message !== "");
    const next = new Map(this.dataErrors);
    const key = `${vmId}:${command.Target}`;
    if (messages.length > 0) {
      next.set(key, messages);
    } else {
      next.delete(key);
    }
    this.dataErrors = next;
  }

  private upsertViewAction(command: ServerActionCommand): void {
    this.viewActions = [
      ...this.viewActions.filter(action => action.VMClassName !== command.VMClassName
        || action.Action !== command.Action
        || action.ActionRenderPosition !== command.ActionRenderPosition),
      command
    ];
  }

  private removeViewAction(command: ServerActionRemoveCommand): void {
    this.viewActions = this.viewActions.filter(action => action.VMClassName !== command.VMClassName
      || action.Action !== command.Action
      || action.ActionRenderPosition !== command.ActionRenderPosition);
  }

  private rowActions(className: string): ServerActionCommand[] {
    const rowMenuPositions = new Set(["ContextMenu", "LeftSide", "ToolBarLeft"]);
    return this.viewActions
      .filter(action => action.VMClassName === className && rowMenuPositions.has(action.ActionRenderPosition))
      .sort((left, right) => left.SortKey.localeCompare(right.SortKey));
  }

  private leftActionGroups(): LeftActionGroup[] {
    const state = this.viewState;
    if (!state) {
      return [];
    }

    const groupedActions = new Map<string, ServerActionCommand[]>();
    for (const action of this.viewActions) {
      if (action.ActionRenderPosition !== "LeftSide") {
        continue;
      }
      const group = groupedActions.get(action.VMClassName) ?? [];
      group.push(action);
      groupedActions.set(action.VMClassName, group);
    }

    const groups: LeftActionGroup[] = [];
    for (const [className, actions] of groupedActions) {
      const target = className === "GLOBAL"
        ? undefined
        : className === state.root.className
          ? state.root
          : state.getCurrentObject(className);
      if (className !== "GLOBAL" && !target) {
        continue;
      }
      groups.push({
        className,
        name: actions[0]?.GroupHeader || (className === "GLOBAL" ? "Application" : className),
        target,
        actions: actions.sort((left, right) => left.SortKey.localeCompare(right.SortKey))
      });
    }
    return groups.sort((left, right) => Number(right.className === "GLOBAL") - Number(left.className === "GLOBAL"));
  }

  private renderLeftActions(): TemplateResult | typeof nothing {
    const actionGroups = this.leftActionGroups();
    if (actionGroups.length === 0 || this.viewDescription?.hideSidebar === true) {
      return nothing;
    }

    const groups: LeftSideMenuGroup[] = actionGroups.map(group => {
      const subgroups = new Map<string, ServerActionCommand[]>();
      for (const action of group.actions) {
        const subgroupName = action.SubMenuGroup ?? "";
        const subgroup = subgroups.get(subgroupName) ?? [];
        subgroup.push(action);
        subgroups.set(subgroupName, subgroup);
      }
      return {
        className: group.className,
        name: group.name,
        targetVMClassId: group.target?.vmClassId,
        subgroups: [...subgroups].map(([name, actions]) => ({
          name,
          actions: actions.map(command => {
            const actionKey = group.target
              ? `${command.VMClassName}:${command.Action}:${group.target.vmClassId}`
              : `${command.VMClassName}:${command.Action}`;
            return {
              command,
              disabled: !command.Enable || this.executingActions.has(actionKey)
            };
          })
        }))
      };
    });
    const context: LeftSideMenuContext = {
      groups,
      open: this.actionPanelOpen,
      mobileViewport: this.mobileViewport,
      onAction: (action, targetVMClassId, event) => {
        if (this.mobileViewport) {
          this.actionPanelOpen = false;
        }
        if (targetVMClassId && targetVMClassId !== this.viewState?.root.vmClassId) {
          void this.executeRowAction(action, targetVMClassId, event);
        } else {
          void this.executeViewAction(action.VMClassName, action.Action, event);
        }
      }
    };
    const reference = resolveRuntimeOverride("LeftSideMenu", document.baseURI);
    const status = this.runtimeComponentStatuses.get(this.runtimeStatusKey(reference));
    if (status?.state === "loaded") {
      return html`${renderRuntimeComponent(reference, context)}`;
    }
    if (status?.state === "failed") {
      return this.renderMissingComponent("LeftSideMenu", status.fileUrl, status.error);
    }
    return renderStandardLeftSideMenu(context);
  }

  private toolbarEntries(position: "ToolBarLeft" | "ToolBarRight"): ToolbarEntry[] {
    const state = this.viewState;
    if (!state) {
      return [];
    }
    const subgroups = new Map<string, ToolbarAction[]>();
    const sortKeys = new Map<string, string>();
    const actions = this.viewActions
      .filter(action => action.ActionRenderPosition === position
        || (position === "ToolBarLeft" && action.ActionRenderPosition === "LeftSide"))
      // AngularJS renders only GLOBAL (state) actions on the right side of the toolbar.
      .filter(action => position !== "ToolBarRight" || action.VMClassName === "GLOBAL")
      .sort((left, right) => left.SortKey.localeCompare(right.SortKey));
    for (const command of actions) {
      const target = command.VMClassName === "GLOBAL"
        ? undefined
        : command.VMClassName === state.root.className
          ? state.root
          : state.getCurrentObject(command.VMClassName);
      if (command.VMClassName !== "GLOBAL" && !target) {
        continue;
      }
      const name = position === "ToolBarRight" ? "" : command.SubMenuGroup ?? "";
      const actionKey = target
        ? `${command.VMClassName}:${command.Action}:${target.vmClassId}`
        : `${command.VMClassName}:${command.Action}`;
      const group = subgroups.get(name) ?? [];
      group.push({
        command,
        disabled: !command.Enable || this.executingActions.has(actionKey),
        targetVMClassId: target?.vmClassId
      });
      subgroups.set(name, group);
      if (!sortKeys.has(name)) {
        sortKeys.set(name, command.SubMenuGroupSortKey ?? name);
      }
    }
    return [...subgroups]
      .sort(([left], [right]) => (sortKeys.get(left) ?? left).localeCompare(sortKeys.get(right) ?? right))
      .map(([name, groupActions]) => ({ name, actions: groupActions }));
  }

  private renderToolbar(): TemplateResult | typeof nothing {
    const usesToolbar = this.viewActions.some(action => action.ActionRenderPosition === "ToolBarLeft"
      || action.ActionRenderPosition === "ToolBarRight");
    if (!usesToolbar) {
      return nothing;
    }
    const left = this.toolbarEntries("ToolBarLeft");
    const right = this.toolbarEntries("ToolBarRight");
    if (left.length === 0 && right.length === 0) {
      return nothing;
    }
    const context: ToolbarContext = {
      left,
      right,
      onAction: (action, event) => {
        if (action.targetVMClassId && action.targetVMClassId !== this.viewState?.root.vmClassId) {
          void this.executeRowAction(action.command, action.targetVMClassId, event);
        } else {
          void this.executeViewAction(action.command.VMClassName, action.command.Action, event);
        }
      }
    };
    const reference = resolveRuntimeOverride("Toolbar", document.baseURI);
    const status = this.runtimeComponentStatuses.get(this.runtimeStatusKey(reference));
    if (status?.state === "loaded") {
      return html`${renderRuntimeComponent(reference, context)}`;
    }
    if (status?.state === "failed") {
      return this.renderMissingComponent("Toolbar", status.fileUrl, status.error);
    }
    return renderStandardToolbar(context);
  }

  private selectCollectionRow(row: VmObject, ownerId: string, collectionName: string): void {
    const collection = this.viewState?.getCollection(ownerId, collectionName) ?? [];
    for (const item of collection) {
      if (item.vmClassId !== row.vmClassId && item.attributes.vCurrent === true) {
        this.viewState?.setAttributeLocally(item.vmClassId, "vCurrent", false);
      }
    }
    const selectedRows = new Map(this.selectedRows);
    selectedRows.set(`${ownerId}:${collectionName}`, row.vmClassId);
    this.selectedRows = selectedRows;
    this.queueUpdate(row.vmClassId, "vCurrent", true);
  }

  private findListViewBinding(control: ViewMetaControl): {
    readonly rootClassName: string;
    readonly collectionName: string;
  } | undefined {
    const rootClassName = control.attributes.PlacingContainerListViewRootVMClass;
    const collectionName = control.attributes.PlacingContainerListViewRootVMColumn;
    if (rootClassName && collectionName) {
      return { rootClassName, collectionName };
    }
    for (const child of control.layoutChildren) {
      const binding = this.findListViewBinding(child);
      if (binding) {
        return binding;
      }
    }
    return undefined;
  }

  private renderListView(
    control: ViewMetaControl,
    wrapperClass: string,
    wrapperStyle: string,
    parentRow?: VmObject
  ): TemplateResult {
    const binding = this.findListViewBinding(control);
    if (!binding) {
      return html`<div class="tk-list-view-error" role="alert">
        List view "${control.wrapperClass}" has no collection binding metadata.
      </div>`;
    }
    const owner = parentRow?.className === binding.rootClassName
      ? parentRow
      : this.viewState?.getCurrentObject(binding.rootClassName);
    const collection = owner
      ? this.viewState?.getCollection(owner.vmClassId, binding.collectionName) ?? []
      : [];
    const collectionKey = owner ? `${owner.vmClassId}:${binding.collectionName}` : "";
    const selectedRowId = this.selectedRows.get(collectionKey);
    return html`<div class="tk-list-view ${wrapperClass}" style=${wrapperStyle || nothing}>
      ${repeat(collection, item => item.vmClassId, item => html`
        <div class=${selectedRowId === item.vmClassId || (!selectedRowId && item.attributes.vCurrent === true)
          ? "tk-list-view__row tk-list-view__row--current"
          : "tk-list-view__row"}
          @click=${() => owner && this.selectCollectionRow(item, owner.vmClassId, binding.collectionName)}
          @contextmenu=${(event: MouseEvent) => owner && this.openRowContextMenu(
            event,
            item,
            owner.vmClassId,
            binding.collectionName,
            true
          )}
          @dblclick=${(event: MouseEvent) => owner && this.handleRowDoubleClick(
            event,
            item,
            owner.vmClassId,
            binding.collectionName,
            true
          )}>
          ${this.renderControlChildren(
            control, item, false,
            owner ? () => this.selectCollectionRow(item, owner.vmClassId, binding.collectionName) : undefined,
            control.layoutChildren
          )}
        </div>
      `)}
      ${this.renderGenericRowContextMenu()}
    </div>`;
  }

  private toggleGridSort(gridKey: string, column: string): void {
    const current = this.gridSorts.get(gridKey);
    const direction = current?.column === column && current.direction === "ascending"
      ? "descending"
      : "ascending";
    const next = new Map(this.gridSorts);
    next.set(gridKey, { column, direction });
    this.gridSorts = next;
  }

  private sortGridRows(rows: readonly VmObject[], sort: GridSort | undefined): readonly VmObject[] {
    if (!sort) {
      return rows;
    }
    const direction = sort.direction === "ascending" ? 1 : -1;
    const valueFor = (row: VmObject): string | number | boolean | null => {
      const value = row.attributes[sort.column];
      if (value === null || value === undefined) {
        return null;
      }
      if (value instanceof Date) {
        return value.getTime();
      }
      if (typeof value === "object") {
        if (Array.isArray(value)) {
          return value.join(", ");
        }
        const reference = this.viewState?.getReference(value);
        const presentation = reference?.attributes.Presentation ?? reference?.attributes.Name;
        const referenceId = "id" in value ? value.id : "";
        return typeof presentation === "string" ? presentation : reference?.id ?? referenceId;
      }
      return value;
    };
    return rows
      .map((row, index) => ({ row, index, value: valueFor(row) }))
      .sort((left, right) => {
        if (left.value === null) return right.value === null ? left.index - right.index : 1;
        if (right.value === null) return -1;
        let comparison: number;
        if (typeof left.value === "number" && typeof right.value === "number") {
          comparison = left.value - right.value;
        } else if (typeof left.value === "boolean" && typeof right.value === "boolean") {
          comparison = Number(left.value) - Number(right.value);
        } else {
          comparison = String(left.value).localeCompare(String(right.value), undefined, {
            numeric: true,
            sensitivity: "base"
          });
        }
        return comparison === 0 ? left.index - right.index : comparison * direction;
      })
      .map(item => item.row);
  }

  private beginGridColumnResize(event: PointerEvent, gridKey: string, columnIndex: number): void {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const table = handle instanceof HTMLElement ? handle.closest("table") : null;
    const columnElement = table?.querySelector<HTMLTableColElement>(`col[data-column-index="${columnIndex}"]`);
    if (!handle || !(handle instanceof HTMLElement) || !columnElement) {
      return;
    }
    // Freeze every column and the table at pixel sizes so a 100% table width cannot redistribute the delta onto the other columns.
    const cols = [...(table?.querySelectorAll<HTMLTableColElement>("col") ?? [])];
    const widths = cols.map(col => col.getBoundingClientRect().width);
    cols.forEach((col, i) => { col.style.width = `${widths[i]}px`; });
    // Stops the span ResizeObserver from redistributing widths if the scrollbars change while dragging.
    columnElement.setAttribute("data-resized", "");
    if (table) {
      table.style.setProperty("min-width", "0", "important");
      table.style.width = `${widths.reduce((sum, w) => sum + w, 0)}px`;
    }
    this.columnResize = {
      gridKey,
      columnIndex,
      startX: event.clientX,
      startWidth: columnElement.getBoundingClientRect().width,
      columnElement
    };
    handle.setPointerCapture(event.pointerId);
  }

  private moveGridColumnResize(event: PointerEvent): void {
    if (!this.columnResize) {
      return;
    }
    const width = Math.max(48, this.columnResize.startWidth + event.clientX - this.columnResize.startX);
    const { columnElement } = this.columnResize;
    const table = columnElement.closest("table");
    columnElement.style.width = `${width}px`;
    const content = table?.parentElement;
    const last = table ? [...table.querySelectorAll<HTMLTableColElement>("col[data-span]")].pop() : undefined;
    if (table && content && last) {
      const cols = [...table.querySelectorAll<HTMLTableColElement>("col")];
      const total = cols.reduce((sum, col) => sum + parseFloat(col.style.width || `${col.getBoundingClientRect().width}`), 0);
      const slack = Math.floor(content.clientWidth) - 1 - total;
      const design = Number(last.dataset.designWidth) || 0;
      const lastWidth = parseFloat(last.style.width || `${last.getBoundingClientRect().width}`);
      const adjustment = slack > 0
        ? slack
        : last !== columnElement && lastWidth > design
          ? -Math.min(-slack, lastWidth - design)
          : 0;
      last.style.width = `${lastWidth + adjustment}px`;
      table.style.width = `${total + adjustment}px`;
    }
  }

  private resetGridColumnWidth(gridKey: string, columnIndex: number, handle: HTMLElement): void {
    const table = handle.closest("table");
    const content = table?.parentElement;
    const column = table?.querySelector<HTMLTableColElement>(`col[data-column-index="${columnIndex}"]`);
    const design = Number(column?.dataset.designWidth);
    if (!table || !content || !column || !design) {
      return;
    }
    const cols = [...table.querySelectorAll<HTMLTableColElement>("col")];
    cols.forEach(col => { col.style.width = `${col.getBoundingClientRect().width}px`; });
    column.style.width = `${design}px`;
    const last = [...table.querySelectorAll<HTMLTableColElement>("col[data-span]")].pop();
    let total = cols.reduce((sum, col) => sum + parseFloat(col.style.width), 0);
    if (last && last !== column) {
      const lastDesign = Number(last.dataset.designWidth) || 0;
      const target = Math.max(lastDesign, parseFloat(last.style.width) + (Math.floor(content.clientWidth) - 1 - total));
      last.style.width = `${target}px`;
      total = cols.reduce((sum, col) => sum + parseFloat(col.style.width), 0);
    }
    table.style.width = `${total}px`;
    const widths = new Map(this.gridColumnWidths);
    widths.set(`${gridKey}:${columnIndex}`, design);
    this.gridColumnWidths = widths;
  }

  private endGridColumnResize(): void {
    if (!this.columnResize) {
      return;
    }
    const { gridKey, columnIndex, columnElement } = this.columnResize;
    const table = columnElement.closest("table");
    const content = table?.parentElement;
    if (table && content) {
      // Leftover space goes to the last data column so fixed (multi-select / row-menu) columns keep their width and the others do not shift.
      const dataColumns = [...table.querySelectorAll<HTMLTableColElement>("col[data-span]")];
      const all = [...table.querySelectorAll<HTMLTableColElement>("col")];
      const total = all.reduce((sum, col) => sum + col.getBoundingClientRect().width, 0);
      const slack = Math.floor(content.clientWidth) - 1 - Math.ceil(total);
      const last = dataColumns[dataColumns.length - 1];
      if (slack > 0 && last) {
        last.style.width = `${last.getBoundingClientRect().width + slack}px`;
      }
    }
    table?.style.removeProperty("min-width");
    const widths = new Map(this.gridColumnWidths);
    widths.set(`${gridKey}:${columnIndex}`, columnElement.getBoundingClientRect().width);
    this.gridColumnWidths = widths;
    this.columnResize = undefined;
  }

  private resizeGridColumnByKeyboard(event: KeyboardEvent, gridKey: string, columnIndex: number): void {
    const delta = event.key === "ArrowLeft" ? -12 : event.key === "ArrowRight" ? 12 : 0;
    if (delta === 0 || !(event.currentTarget instanceof HTMLElement)) {
      return;
    }
    event.preventDefault();
    const table = event.currentTarget.closest("table");
    const columnElement = table?.querySelector<HTMLTableColElement>(`col[data-column-index="${columnIndex}"]`);
    if (!columnElement) {
      return;
    }
    const currentWidth = this.gridColumnWidths.get(`${gridKey}:${columnIndex}`)
      ?? columnElement.getBoundingClientRect().width;
    const widths = new Map(this.gridColumnWidths);
    widths.set(`${gridKey}:${columnIndex}`, Math.max(48, currentWidth + delta));
    this.gridColumnWidths = widths;
  }

  private openRowContextMenu(
    event: MouseEvent,
    row: VmObject,
    ownerId: string,
    collectionName: string,
    isListView = false
  ): void {
    event.preventDefault();
    event.stopPropagation();
    this.selectCollectionRow(row, ownerId, collectionName);
    this.rowContextMenu = {
      rowVMClassId: row.vmClassId,
      collectionOwnerId: ownerId,
      collectionName,
      isListView,
      x: Math.max(4, Math.min(event.clientX, window.innerWidth - 220)),
      y: Math.max(4, Math.min(event.clientY, window.innerHeight - 100))
    };
  }

  private handleRowDoubleClick(
    event: MouseEvent,
    row: VmObject,
    ownerId: string,
    collectionName: string,
    isListView = false
  ): void {
    event.preventDefault();
    event.stopPropagation();
    this.selectCollectionRow(row, ownerId, collectionName);
    const action = this.rowActions(row.className).find(candidate =>
      candidate.Enable && typeof candidate.View === "string" && candidate.View.trim() !== ""
    );
    if (action) {
      void this.executeRowAction(action, row.vmClassId);
    } else {
      this.openRowContextMenu(event, row, ownerId, collectionName, isListView);
    }
  }

  private renderGenericRowContextMenu(): TemplateResult | typeof nothing {
    const menu = this.rowContextMenu;
    if (!menu?.isListView) {
      return nothing;
    }
    const row = this.viewState?.getObject(menu.rowVMClassId);
    if (!row) {
      return nothing;
    }
    const groups = new Map<string, ServerActionCommand[]>();
    for (const action of this.rowActions(row.className)) {
      const name = action.SubMenuGroup ?? "";
      const group = groups.get(name) ?? [];
      group.push(action);
      groups.set(name, group);
    }
    const orderedGroups = [...groups.entries()].sort(([leftName, leftActions], [rightName, rightActions]) => {
      const leftKey = leftActions[0]?.SubMenuGroupSortKey ?? leftName;
      const rightKey = rightActions[0]?.SubMenuGroupSortKey ?? rightName;
      return leftKey.localeCompare(rightKey);
    });
    return html`<div class="row-context-menu" role="menu"
      aria-label=${`${row.className} actions`}
      style=${`left:${menu.x}px;top:${menu.y}px`}
      @click=${(event: Event) => event.stopPropagation()}
      @keydown=${(event: KeyboardEvent) => {
        if (event.key === "Escape") {
          this.rowContextMenu = undefined;
        }
      }}>
      ${orderedGroups.length > 0
        ? orderedGroups.map(([groupName, actions]) => html`
            ${groupName ? html`<div class="row-menu-group">${groupName}</div>` : nothing}
            ${actions.map(action => html`
              <button type="button" role="menuitem" ?disabled=${!action.Enable}
                @click=${(event: MouseEvent) => {
                  event.stopPropagation();
                  this.rowContextMenu = undefined;
                  void this.executeRowAction(action, menu.rowVMClassId, event);
                }}>${action.Presentation || action.Action}</button>
            `)}
          `)
        : html`<button type="button" role="menuitem" disabled>No actions available</button>`}
    </div>`;
  }

  private showError(error: unknown): void {
    this.reportError(error instanceof Error ? error.message : String(error));
    console.error("Turnkey Lit client error", error);
  }

  // Errors are shown as notifications; the inline banner is only a fallback while no view is displayed.
  private reportError(message: string): void {
    if (message !== this.errorMessage) {
      this.notify(message, "error", 6000);
    }
    this.errorMessage = message;
  }

  private renderErrorBanner(): TemplateResult | typeof nothing {
    return this.errorMessage
      ? html`<div class="status error" role="alert">${this.errorMessage}</div>`
      : nothing;
  }

  private renderMetadataStyles(): TemplateResult {
    const parentStyles = this.activeModal?.parent.viewDescription?.styles ?? "";
    const currentStyles = this.viewDescription?.styles ?? "";
    const sharedStyles = [...document.head.querySelectorAll<HTMLLinkElement>("link[data-lit-shadow-style]")];
    return html`
      ${sharedStyles.map(source => html`<link rel="stylesheet" data-lit-style=${source.href} href=${source.href}
        @error=${() => console.error(`Failed to load shared stylesheet "${source.href}".`)}>`)}
      <link rel="stylesheet" data-lit-model-styles href=${this.modelStylesheetUrl()}
        @error=${() => console.error(`Failed to load model stylesheet "${this.modelStylesheetUrl()}".`)}>
      <style>${parentStyles}\n${currentStyles}</style>
    `;
  }

  private isAbortError(error: unknown): boolean {
    return error instanceof DOMException && error.name === "AbortError";
  }

  private renderValue(object: VmObject, name: string, value: VmAttributeValue) {
    if (Array.isArray(value)) {
      const items = value
        .map(id => this.viewState?.getObject(id))
        .filter((item): item is VmObject => item !== undefined);
      return html`<span class="collection">${items.map(item => `${item.className} (${item.id})`).join(", ")}</span>`;
    }
    if (value && typeof value === "object" && !(value instanceof Date) && "kind" in value) {
      const target = this.viewState?.getReference(value);
      return html`<span class="reference">${target ? `${target.className} (${target.id})` : value.id}</span>`;
    }
    if (value instanceof Date) {
      return html`<input type="datetime-local" .value=${this.dateInputValue(value)}
        @change=${(event: Event) => {
          const input = event.currentTarget as HTMLInputElement;
          this.queueUpdate(object.vmClassId, name, input.value ? new Date(input.value) : null);
        }}>`;
    }
    if (typeof value === "boolean") {
      return html`<input type="checkbox" .checked=${value}
        @change=${(event: Event) => this.queueUpdate(
          object.vmClassId,
          name,
          (event.currentTarget as HTMLInputElement).checked
        )}>`;
    }
    if (typeof value === "string" || typeof value === "number" || value === null) {
      const numeric = typeof value === "number";
      return html`<input type=${numeric ? "number" : "text"} .value=${value === null ? "" : String(value)}
        @change=${(event: Event) => {
          const text = (event.currentTarget as HTMLInputElement).value;
          this.queueUpdate(object.vmClassId, name, numeric && text !== "" ? Number(text) : text || null);
        }}>`;
    }
    return nothing;
  }

  private loadRuntimeComponents(controls: readonly ViewMetaControl[]): void {
    for (const control of controls) {
      if (control.tagName.startsWith("tk-") && control.tagName !== "tk-layout-container"
        && !this.runtimeOverrideRequests.has(control.tagName)) {
        const request = this.loadRuntimeOverride(control.tagName);
        this.runtimeOverrideRequests.set(control.tagName, request);
      }
      const name = runtimeComponentName(control);
      if (name && !this.runtimeComponentRequests.has(name)) {
        const request = this.loadRuntimeComponent(name);
        this.runtimeComponentRequests.set(name, request);
      }
      this.loadRuntimeComponents(control.columns);
      this.loadRuntimeComponents(control.layoutChildren);
    }
  }

  private async loadRuntimeComponent(name: string): Promise<void> {
    let fileUrl = `../EXT_Components_lit/${name}/index.js`;
    try {
      const reference = resolveRuntimeComponent(name, document.baseURI);
      fileUrl = reference.fileUrl;
      this.setRuntimeComponentStatus(this.runtimeStatusKey(reference), { state: "loading", fileUrl });
      await import(/* webpackIgnore: true */ reference.fileUrl);
      if (!customElements.get(reference.elementName)) {
        throw new Error(`The module did not register custom element <${reference.elementName}>.`);
      }
      this.setRuntimeComponentStatus(this.runtimeStatusKey(reference), { state: "loaded", fileUrl });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.setRuntimeComponentStatus(`custom:${name}`, { state: "failed", fileUrl, error: message });
      console.error(`Failed to load Lit component "${name}" from ${fileUrl}`, error);
    }
  }

  private async loadRuntimeOverride(tagName: string): Promise<void> {
    let reference;
    try {
      reference = resolveRuntimeOverride(tagName, document.baseURI);
      this.setRuntimeComponentStatus(this.runtimeStatusKey(reference), {
        state: "loading",
        fileUrl: reference.fileUrl
      });
      const overrides = await this.loadRuntimeOverrideManifest();
      if (!overrides.has(tagName)) {
        this.setRuntimeComponentStatus(this.runtimeStatusKey(reference), {
          state: "absent",
          fileUrl: reference.fileUrl
        });
        return;
      }

      await import(/* webpackIgnore: true */ reference.fileUrl);
      if (!customElements.get(reference.elementName)) {
        throw new Error(`The module did not register custom element <${reference.elementName}>.`);
      }
      this.setRuntimeComponentStatus(this.runtimeStatusKey(reference), {
        state: "loaded",
        fileUrl: reference.fileUrl
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const overrideName = namedOverrideFolders[tagName] ?? tagName;
      const fileUrl = reference?.fileUrl ?? `components/overrides/${overrideName}/index.js`;
      this.setRuntimeComponentStatus(
        reference ? this.runtimeStatusKey(reference) : `override:${tagName}`,
        {
        state: "failed",
        fileUrl,
        error: message
        }
      );
      console.error(`Failed to load Lit override for "${tagName}" from ${fileUrl}`, error);
    }
  }

  private loadRuntimeOverrideManifest(): Promise<ReadonlySet<string>> {
    if (!this.runtimeOverrideManifestRequest) {
      const manifestUrl = new URL("components/overrides/manifest.json", document.baseURI);
      this.runtimeOverrideManifestRequest = fetch(manifestUrl, { cache: "no-store" })
        .then(async response => {
          if (response.status === 404) {
            return new Set<string>();
          }
          if (!response.ok) {
            throw new Error(`Override manifest request failed (${response.status} ${response.statusText}).`);
          }
          const manifest: unknown = await response.json();
          if (!manifest || typeof manifest !== "object" || !("overrides" in manifest)
            || !Array.isArray(manifest.overrides)
            || !manifest.overrides.every((tag): tag is string => typeof tag === "string" && isValidOverrideTag(tag))) {
            throw new TypeError(`Override manifest must contain an overrides array of valid tk-* control tags or named components: ${Object.keys(namedOverrideFolders).join(", ")}.`);
          }
          return new Set(manifest.overrides);
        });
    }
    return this.runtimeOverrideManifestRequest;
  }

  private runtimeStatusKey(reference: { readonly kind: "custom" | "override"; readonly name: string }): string {
    return `${reference.kind}:${reference.name}`;
  }

  private setRuntimeComponentStatus(name: string, status: RuntimeComponentStatus): void {
    const statuses = new Map(this.runtimeComponentStatuses);
    statuses.set(name, status);
    this.runtimeComponentStatuses = statuses;
  }

  private renderRequestedComponent(
    control: ViewMetaControl,
    name: string,
    context: LitComponentContext
  ): TemplateResult {
    const commonClass = appendOuterCSSGridClass(
      context,
      `view-control tk-component tk-lit-component ${control.wrapperClass} ${context.style}`
    );
    let reference;
    try {
      reference = resolveRuntimeComponent(name, document.baseURI);
    } catch (error) {
      return this.renderMissingComponent(
        name,
        `../EXT_Components_lit/${name}/index.js`,
        String(error),
        commonClass,
        control.wrapperStyle
      );
    }

    const status = this.runtimeComponentStatuses.get(this.runtimeStatusKey(reference));
    if (status?.state === "loaded") {
      return html`<div class=${commonClass} style=${this.componentWrapperStyle(control.wrapperStyle, context.minSize)}>
        ${renderRuntimeComponent(reference, context)}
      </div>`;
    }
    if (status?.state === "failed") {
      return this.renderMissingComponent(name, status.fileUrl, status.error, commonClass, control.wrapperStyle);
    }
    if (status?.state === "absent") {
      return this.renderMissingComponent(name, status.fileUrl, "Component file was not found.", commonClass, control.wrapperStyle);
    }
    return html`<div class="${commonClass} tk-lit-component-loading" style=${control.wrapperStyle || nothing}
      role="status">Loading Lit component "${name}"…</div>`;
  }

  private renderStandardOverride(
    control: ViewMetaControl,
    context: LitComponentContext
  ): TemplateResult | undefined {
    let reference;
    try {
      reference = resolveRuntimeOverride(control.tagName, document.baseURI);
    } catch {
      return undefined;
    }
    const status = this.runtimeComponentStatuses.get(this.runtimeStatusKey(reference));
    if (status?.state === "absent") {
      return undefined;
    }
    if (status?.state === "failed") {
      return this.renderMissingComponent(control.tagName, status.fileUrl, status.error);
    }
    if (status?.state !== "loaded") {
      return undefined;
    }
    return html`<div class="tk-component tk-lit-component ${control.wrapperClass} ${context.style}"
      style=${this.componentWrapperStyle(control.wrapperStyle, context.minSize)}>
      ${renderRuntimeComponent(reference, context)}
    </div>`;
  }

  private renderMissingComponent(
    name: string,
    fileUrl: string,
    error: string,
    className = "tk-component tk-lit-component tk-lit-component-missing",
    style?: string
  ): TemplateResult {
    return html`<div class="${className} tk-lit-component-missing" style=${style || nothing} role="alert">
      <strong>Lit component "${name}" is unavailable.</strong>
      <div>Expected file: <code>${fileUrl}</code></div>
      <div>${error}</div>
    </div>`;
  }

  private cellStyleFor(control: ViewMetaControl, row: VmObject): string {
    if (control.tagName === "tk-layout-container") {
      return "";
    }
    const attributes = control.attributes;
    const column = attributes.BindInfoColumn;
    const statusObject = this.viewState?.getReference(this.viewState.root.attributes.VM_Status);
    const prefix = attributes.id?.replace(/\./g, "_") || (column ? `${row.className}_${column}` : undefined);
    const dataBound = (column && row.attributes[`${column}_Style`])
      || (prefix ? statusObject?.attributes[`${prefix}_Style`] : undefined);
    return typeof dataBound === "string" && dataBound.trim() !== "" ? dataBound : attributes.StaticStyle ?? "";
  }

  private renderMetaControl(
    control: ViewMetaControl,
    row?: VmObject,
    isGridCell = false,
    beforeAction?: () => void,
    recurseTemplate?: readonly ViewMetaControl[],
    readOnlyDisplay = false,
    renderCustomButton?: (context: LitComponentContext) => TemplateResult
  ): TemplateResult | typeof nothing {
    if (control.tagName === "tk-layout-container") {
      const ownerClassName = control.attributes.PlacingContainerOwnerVMClass;
      const owner = ownerClassName && row?.className === ownerClassName
        ? row
        : ownerClassName
          ? this.viewState?.getCurrentObject(ownerClassName)
          : row;
      const visibleColumn = control.attributes.PCVisibleColumn;
      if (visibleColumn && owner?.attributes[visibleColumn] === false) {
        return nothing;
      }
      const styleColumn = control.attributes.PCStyleColumn;
      const dynamicStyle = styleColumn ? owner?.attributes[styleColumn] : undefined;
      const wrapperClass = mergeClassNames(
        control.wrapperClass,
        typeof dynamicStyle === "string" ? dynamicStyle : ""
      );
      if (control.attributes.IsListView?.toLowerCase() === "true") {
        return this.renderListView(control, wrapperClass, control.wrapperStyle, row);
      }
      return html`
        <div class=${wrapperClass} style=${control.wrapperStyle || nothing}>
          ${this.renderControlChildren(control, row, isGridCell, beforeAction, recurseTemplate)}
        </div>
      `;
    }

    const attributes = control.attributes;
    const nesting = attributes.BindInfoNesting ?? this.route.viewName;
    const column = attributes.BindInfoColumn;
    const stringFormat = control.taggedValues.StringFormat ?? "";
    const staticLabel = attributes.StaticLabel ?? attributes.label ?? "";
    const typeName = (attributes.TypeCSharp ?? "").split(".").pop() ?? "";
    const target = row ?? this.viewState?.getCurrentObject(nesting);
    const value = column ? target?.attributes[column] : undefined;
    const statusObject = this.viewState?.getReference(this.viewState.root.attributes.VM_Status);
    const statusPrefix = attributes.id?.replace(/\./g, "_");
    const readCompanion = (suffix: string): VmAttributeValue | undefined => {
      const objectValue = column && target?.attributes[`${column}${suffix}`];
      if (objectValue !== undefined) {
        return objectValue;
      }
      const prefix = statusPrefix || (target && column ? `${target.className}_${column}` : undefined);
      return prefix ? statusObject?.attributes[`${prefix}${suffix}`] : undefined;
    };
    const visibleValue = readCompanion("_Visible");
    const enabledValue = readCompanion("_Enabled");
    const readOnlyValue = readCompanion("_ReadOnly");
    // Angular binds ng-show to the value, so null (not yet evaluated or false) hides the control too.
    const visible = visibleValue === undefined || Boolean(visibleValue);
    const enabled = enabledValue !== false;
    const readOnly = readOnlyValue === true || !enabled;
    const dataBoundStyle = readCompanion("_Style");
    const dataBoundLabel = readCompanion("_Label");
    const dataBoundPlaceholder = readCompanion("_Placeholder");
    const helperTextValue = readCompanion("_HelperText");
    const label = typeof dataBoundLabel === "string" && dataBoundLabel !== ""
      ? dataBoundLabel
      : staticLabel;
    const style = typeof dataBoundStyle === "string" && dataBoundStyle.trim() !== ""
      ? dataBoundStyle
      : attributes.StaticStyle ?? "";
    const placeholder = (typeof dataBoundPlaceholder === "string" && dataBoundPlaceholder !== ""
      ? dataBoundPlaceholder
      : undefined)
      ?? control.taggedValues.Placeholder
      ?? attributes.placeholder
      ?? "";
    const helperText = typeof helperTextValue === "string" ? helperTextValue : "";
    if (!visible) {
      return nothing;
    }
    if (readOnlyDisplay && isGridCell) {
      if (control.tagName === "tk-checkbox") {
        return html`<div class="tk-checkbox__inner"><label class="tk-checkbox__content tk-checkbox__content--disabled"><input type="checkbox" class="tk-checkbox__native" disabled .checked=${value === true}>${checkboxInteractive()}</label></div>`;
      }
      if (control.tagName === "tk-textfield" || control.tagName === "tk-datepicker") {
        const shown = value === null || value === undefined
          ? ""
          : value instanceof Date
            ? (value.getFullYear() <= 1 ? "" : this.dateInputValue(value).slice(0, control.taggedValues.ShowTime?.toLowerCase()             === "true" ? undefined : 10))
            : typeof value === "number" && stringFormat
              ? formatNumber(value, stringFormat)
              : typeof value === "object" ? "" : /^0*1-01-01/.test(String(value)) ? "" : String(value);
        return html`<div title=${shown}>${shown}</div>`;
      }
    }
    if (control.tagName === "tk-recursepoint") {
      const recurseColumn = attributes.BindInfoColumn;
      const children = row && recurseColumn
        ? this.viewState?.getCollection(row.vmClassId, recurseColumn) ?? []
        : [];
      if (!recurseTemplate) {
        return html`<div class="tk-recursepoint-error" role="alert">
          Recursive control "${recurseColumn ?? control.wrapperClass}" has no template.
        </div>`;
      }
      return html`<div class="tk-recursepoint ${control.wrapperClass}" style=${control.wrapperStyle || nothing}>
        ${repeat(children, item => item.vmClassId, item => html`
          <div class="tk-recursepoint__row">
            ${recurseTemplate.map(child => this.renderMetaControl(
              child,
              item,
              false,
              beforeAction,
              recurseTemplate
            ))}
          </div>
        `)}
      </div>`;
    }
    const writable = target !== undefined && column !== undefined && enabled && !readOnly
      && attributes.StaticStyle?.toLowerCase() !== "readonly"
      && attributes.readonly === undefined
      && attributes.disabled !== "true";
    const targetClass = target?.className;
    const targetId = target?.vmClassId;
    const inputType = control.tagName === "tk-datepicker"
      ? (control.taggedValues.ShowTime?.toLowerCase() === "true" ? "datetime-local" : "date")
      : typeName === "Boolean" || typeName === "bool"
        ? "checkbox"
        : attributes.type ?? (typeName.match(/^(Byte|Int16|Int32|Int64|Decimal|Double)$/) ? "number" : "text");
    const requestedComponent = runtimeComponentName(control);
    const collection = control.tagName === "tk-select"
      ? (() => {
          const pickListName = attributes.BindInfoPicklist;
          const pickListOwner = this.viewState?.getCurrentObject(nesting);
          return pickListName && pickListOwner
            ? this.viewState?.getCollection(pickListOwner.vmClassId, pickListName) ?? []
            : [];
        })()
      : control.tagName === "tk-data-grid" && column && targetId
      ? this.viewState?.getCollection(targetId, column) ?? []
      : Array.isArray(value)
      ? value.map(id => this.viewState?.getObject(id)).filter((item): item is VmObject => item !== undefined)
      : undefined;
    const actionName = attributes.AbstractAction || column;
    const stringValue = value === null || value === undefined
      ? ""
      : value instanceof Date
        ? this.dateInputValue(value).slice(0, inputType === "date" ? 10 : undefined)
        : typeof value === "number" && stringFormat
          ? formatNumber(value, stringFormat)
          : typeof value === "object"
            ? this.viewState?.getReference(value)?.id ?? ""
            : String(value);
    const externalIdAttribute = column ? `${column}_AsExternalId` : undefined;
    const externalIdValue = externalIdAttribute ? target?.attributes[externalIdAttribute] : undefined;
    const selectedId = value && typeof value === "object" && !(value instanceof Date) && "kind" in value
      ? this.viewState?.getReference(value)?.id ?? ""
      : typeof value === "string"
        ? value
        : "";
    const selectedExternalId = typeof externalIdValue === "string"
      ? externalIdValue
      : selectedId;
    const actionKey = targetClass && actionName ? `${targetClass}:${actionName}` : "";
    const minWidth = (this.viewDescription?.vmColWidth ?? 0) * this.spanSize(attributes.ColSpan);
    const minHeight = (this.viewDescription?.vmColHeight ?? 0) * this.spanSize(attributes.RowSpan);
    const context: LitComponentContext = {
      componentName: requestedComponent ?? control.tagName,
      metadata: control,
      id: attributes.id,
      object: target,
      value,
      collection,
      displayValue: stringValue,
      blobDownloadUrl: column && this.viewState
        ? new URL(`api/GetVMFile?${new URLSearchParams({ vmid: this.viewState.vmId, vmclassid: this.viewState.root.vmClassId, col: column })}`, document.baseURI).toString()
        : undefined,
      inputType,
      selectedExternalId,
      actionExecuting: actionKey !== "" && this.executingActions.has(actionKey),
      renderedActionEnabled: attributes.RendersAction
        ? (statusObject?.attributes[`${targetClass}_${attributes.RendersAction}_Enabled`] as boolean | undefined)
          ?? this.viewActions.find(candidate => candidate.VMClassName === targetClass && candidate.Action === attributes.RendersAction)?.Enable
          ?? false
        : undefined,
      label,
      placeholder,
      helperText,
      errors: attributes.id ? this.dataErrors.get(`${this.viewState?.vmId ?? ""}:${attributes.id}`) ?? [] : [],
      style,
      visible,
      enabled: enabled && !readOnly && attributes.disabled !== "true"
        && attributes.StaticStyle?.toLowerCase() !== "readonly",
      readOnly: readOnly || !enabled || attributes.readonly !== undefined
        || attributes.disabled === "true" || attributes.StaticStyle?.toLowerCase() === "readonly",
      isGridCell,
      upload: this.uploadStates.get(`${this.viewState?.vmId ?? ""}:${targetId ?? ""}:${attributes.id ?? ""}`),
      minSize: { width: minWidth, height: minHeight },
      onChange: newValue => {
        if (writable && targetId && column) {
          const attribute = control.tagName === "tk-select" ? `${column}_AsExternalId` : column;
          this.queueUpdate(targetId, attribute, newValue);
        }
      },
      setAttribute: (attribute, newValue) => {
        if (!targetId) {
          return Promise.reject(new Error("This component is not bound to a view-model object."));
        }
        return this.setObjectAttribute(targetId, attribute, newValue);
      },
      getStatusAttribute: name => {
        const currentStatusObject = this.viewState?.getReference(this.viewState.root.attributes.VM_Status);
        return currentStatusObject?.attributes[name];
      },
      getViewVariable: name => {
        const variables = this.viewState?.getReference(this.viewState.root.attributes.VM_Variables);
        return variables?.attributes[name];
      },
      getObject: vmClassId => this.viewState?.getObject(vmClassId),
      selectRow: selectedRow => {
        if (targetId && column) {
          this.selectCollectionRow(selectedRow, targetId, column);
          for (const item of this.viewState?.getCollection(targetId, column) ?? []) {
            const selected = item.vmClassId === selectedRow.vmClassId;
            if (item.attributes.vSelected !== selected) {
              this.viewState?.setAttributeLocally(item.vmClassId, "vSelected", selected);
              this.queueUpdate(item.vmClassId, "vSelected", selected);
            }
          }
        }
      },
      uploadFile: file => this.uploadBoundFile(file, control, target, column, writable),
      executeAction: (action = attributes.RendersAction || actionName, event) => {
        if (action && targetClass) {
          beforeAction?.();
          return this.executeViewAction(targetClass, action, event);
        }
        return Promise.resolve(false);
      },
      executeRowAction: (actionRow, action) => {
        const rowAction = this.viewActions.find(candidate =>
          candidate.VMClassName === actionRow.className && candidate.Action === action
        );
        return rowAction
          ? this.executeRowAction(rowAction, actionRow.vmClassId)
          : Promise.resolve(false);
      },
      onError: error => this.showError(error)
    };
    if (renderCustomButton && control.tagName === "tk-button") {
      return renderCustomButton(context);
    }
    const override = this.renderStandardOverride(control, context);
    if (override) {
      return override;
    }
    if (requestedComponent) {
      return this.renderRequestedComponent(control, requestedComponent, context);
    }
    if (control.tagName === "tk-data-grid") {
      const gridCollection = collection ?? [];
      const rowClassesWithActions = new Set(
        [...new Set(gridCollection.map(item => item.className))]
          .filter(className => this.rowActions(className).length > 0)
      );
      const collectionKey = targetId && column ? `${targetId}:${column}` : "";
      const multiSelect = control.taggedValues.MultiSelect?.toLowerCase() === "true";
      const selectedRowId = this.selectedRows.get(collectionKey);
      const menuMatchesCollection = this.rowContextMenu?.collectionOwnerId === targetId
        && this.rowContextMenu?.collectionName === column;
      const gridSort = this.gridSorts.get(collectionKey);
      const menu = menuMatchesCollection ? this.rowContextMenu : undefined;
      const menuRow = menu ? this.viewState?.getObject(menu.rowVMClassId) : undefined;
      const menuActions = menuRow ? this.rowActions(menuRow.className) : [];
      const menuGroups = new Map<string, ServerActionCommand[]>();
      for (const menuAction of menuActions) {
        const groupName = menuAction.SubMenuGroup ?? "";
        const group = menuGroups.get(groupName) ?? [];
        group.push(menuAction);
        menuGroups.set(groupName, group);
      }
      const rowMenuGroups = [...menuGroups.entries()]
        .sort(([leftName, leftActions], [rightName, rightActions]) => {
          const leftKey = leftActions[0]?.SubMenuGroupSortKey ?? leftName;
          const rightKey = rightActions[0]?.SubMenuGroupSortKey ?? rightName;
          return leftKey.localeCompare(rightKey);
        })
        .map(([name, actions]) => ({ name, actions }));
      const gridStatus = this.viewState?.getReference(this.viewState.root.attributes.VM_Status);
      const columnNames = new Set(control.columns.map(item => item.attributes.BindInfoColumn));
      // A column named <other column>_Style/_Visible/... only feeds its base column (see VMClass.GetSubCol).
      // Like Angular/Blazor, _Style/_ReadOnly/_Placeholder columns only carry cell metadata and never render, even without a base column in the grid.
      const isCompanionColumn = (item: ViewMetaControl): boolean => {
        const name = item.attributes.BindInfoColumn ?? "";
        return /_(Style|ReadOnly|Placeholder)$/.test(name)
          || (/_(Visible|Enabled|Label|HelperText|AsExternalId)$/.test(name)
            && columnNames.has(name.replace(/_[^_]+$/, "")));
      };
      const isColumnVisible = (item: ViewMetaControl): boolean => {
        if (item.attributes.NotVisible?.toLowerCase() === "true" || isCompanionColumn(item)) {
          return false;
        }
        const statusId = item.attributes.id?.replace(/\./g, "_");
        const visibleValue = statusId ? gridStatus?.attributes[`${statusId}_Visible`] : undefined;
        return visibleValue === undefined || Boolean(visibleValue);
      };
      const visibleColumns = control.columns.filter(isColumnVisible);
      const seekerVariables = this.viewState?.getReference(this.viewState.root.attributes.VM_Variables);
      const seekerNumber = (name: string): number | undefined => {
        const raw = seekerVariables?.attributes[name];
        const parsed = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
        return Number.isFinite(parsed) ? parsed : undefined;
      };
      const seekerPage = seekerNumber("vSeekerPage");
      const seekerPageCount = seekerNumber("vSeekerPageCount");
      const seekerPageSize = seekerNumber("vSeekerPageLength");
      const seekerTotal = seekerNumber("vSeekerResultCount");
      const isSeekerGrid = control.taggedValues.IsSeekerResultGrid?.toLowerCase() === "true";
      const paging = isSeekerGrid
        && seekerVariables && seekerPage !== undefined && seekerPageCount !== undefined
        ? {
            page: seekerPage,
            pageCount: seekerPageCount,
            pageSize: seekerPageSize ?? 0,
            totalCount: seekerTotal ?? 0,
            pageSizes: [...new Set([50, 100, 200, 500, ...(seekerPageSize && seekerPageSize > 0 ? [seekerPageSize] : [])])]
              .sort((left, right) => left - right),
            moreActions: [
              ...(this.viewDescription?.globalSettings.GlobalSeekerGridShowImport?.toLowerCase() === "true"
                ? [{ id: "import", label: "Import from clipboard" }]
                : []),
              { id: "export", label: "Export to file" }
            ],
            moreMenu: this.seekerMoreMenu
          }
        : undefined;
      const gridContext: DataGridContext = {
        ...context,
        paging,
        noResultsBackdrop: isSeekerGrid && seekerTotal === 0,
        onOpenPagingMenu: event => {
          this.seekerMoreMenu = {
            x: Math.max(4, Math.min(event.clientX, window.innerWidth - 220)),
            y: Math.max(4, Math.min(event.clientY, window.innerHeight - 100))
          };
        },
        onDismissPagingMenu: () => { this.seekerMoreMenu = undefined; },
        onPagingMenuAction: actionId => { void this.executeSeekerMoreAction(actionId); },
        onPageAction: pageAction => { void this.executeViewAction("GLOBAL", pageAction); },
        onPageSize: size => {
          if (seekerVariables) {
            this.queueUpdate(seekerVariables.vmClassId, "vSeekerPageLength", size);
          }
        },
        sortedCollection: this.sortGridRows(gridCollection, gridSort),
        isColumnVisible,
        selectedRowId,
        multiSelect,
        sort: gridSort,
        columnWidths: new Map(visibleColumns.map((_, index) => [
          index,
          this.gridColumnWidths.get(`${collectionKey}:${index}`) ?? 0
        ])),
        rowMenu: menu && menuRow ? {
          rowVMClassId: menu.rowVMClassId,
          label: `${menuRow.className} actions`,
          x: menu.x,
          y: menu.y
        } : undefined,
        rowMenuGroups,
        hasRowMenuColumn: rowClassesWithActions.size > 0,
        hasRowActions: item => rowClassesWithActions.has(item.className),
        cellStyle: (cellControl, item) => this.cellStyleFor(cellControl, item),
        renderCell: (cellControl, item) => this.renderMetaControl(
          cellControl,
          item,
          true,
          targetId && column
            ? () => this.selectCollectionRow(item, targetId, column)
            : undefined,
          undefined,
          control.attributes.Editable?.toLowerCase() === "false"
        ),
        onSort: sortColumn => this.toggleGridSort(collectionKey, sortColumn),
        onBeginResize: (event, index) => this.beginGridColumnResize(event, collectionKey, index),
        onMoveResize: event => this.moveGridColumnResize(event),
        onEndResize: () => this.endGridColumnResize(),
        onResetResize: (event, index) => this.resetGridColumnWidth(collectionKey, index, event.currentTarget as HTMLElement),
        onResizeByKeyboard: (event, index) => this.resizeGridColumnByKeyboard(event, collectionKey, index),
        onSelectRow: (item, additive, range) => {
          if (targetId && column) {
            this.selectCollectionRow(item, targetId, column);
            const rows = gridContext.sortedCollection;
            const anchorId = this.gridSelectionAnchors.get(collectionKey);
            const anchorIndex = range ? rows.findIndex(r => r.vmClassId === anchorId) : -1;
            const itemIndex = rows.findIndex(r => r.vmClassId === item.vmClassId);
            const inRange = new Set(anchorIndex >= 0
              ? rows.slice(Math.min(anchorIndex, itemIndex), Math.max(anchorIndex, itemIndex) + 1).map(r => r.vmClassId)
              : []);
            if (anchorIndex < 0) {
              this.gridSelectionAnchors.set(collectionKey, item.vmClassId);
            }
            for (const other of this.viewState?.getCollection(targetId, column) ?? []) {
              const selected = other.vmClassId === item.vmClassId || inRange.has(other.vmClassId)
                || (additive === true && other.attributes.vSelected === true);
              if ((other.attributes.vSelected === true) !== selected) {
                this.viewState?.setAttributeLocally(other.vmClassId, "vSelected", selected);
                this.queueUpdate(other.vmClassId, "vSelected", selected);
              }
            }
          }
        },
        onOpenRowMenu: (event, item) => {
          if (targetId && column) {
            this.openRowContextMenu(event, item, targetId, column);
          }
        },
        onDoubleClickRow: (event, item) => {
          if (targetId && column) {
            this.handleRowDoubleClick(event, item, targetId, column);
          }
        },
        onToggleSelection: (item, selected, range) => {
          const rows = gridContext.sortedCollection;
          const anchorIndex = range ? rows.findIndex(r => r.vmClassId === this.gridSelectionAnchors.get(collectionKey)) : -1;
          const itemIndex = rows.findIndex(r => r.vmClassId === item.vmClassId);
          this.gridSelectionAnchors.set(collectionKey, item.vmClassId);
          if (anchorIndex < 0) {
            this.queueUpdate(item.vmClassId, "vSelected", selected);
            return;
          }
          for (const other of rows.slice(Math.min(anchorIndex, itemIndex), Math.max(anchorIndex, itemIndex) + 1)) {
            if ((other.attributes.vSelected === true) !== selected) {
              this.viewState?.setAttributeLocally(other.vmClassId, "vSelected", selected);
              this.queueUpdate(other.vmClassId, "vSelected", selected);
            }
          }
        },
        onDismissRowMenu: () => { this.rowContextMenu = undefined; },
        onExecuteRowAction: (menuAction, rowVMClassId, event) => {
          void this.executeRowAction(menuAction, rowVMClassId, event);
        }
      };
      return renderDataGrid(gridContext);
    }

    // Like Blazor, these tagged values turn a field into typography (link, download or image).
    if (control.tagName !== "tk-button" && control.tagName !== "tk-image-upload" && control.tagName !== "tk-file-upload"
      && (["DataIsLink", "BlobDownloadLink", "DataIsImageUrl"].some(name => control.taggedValues[name] !== undefined)
        || control.taggedValues["Eco.BlobType"]?.toLowerCase() === "svg")) {
      return renderTypographyControl(context);
    }

    switch (control.tagName) {
      case "tk-inplacepopup": {
        const popupKey = attributes.id ?? "";
        return renderInPlacePopup(
          context,
          html`${control.columns.map(child => this.renderMetaControl(child, row, isGridCell, beforeAction, recurseTemplate))}`,
          {
            alignment: this.openInPlacePopups.get(popupKey),
            onOpen: event => this.openInPlacePopup(popupKey, event)
          }
        );
      }
      case "tk-button":
        return renderButton(context);
      case "tk-checkbox":
        return renderCheckbox(context);
      case "tk-datepicker":
        return renderDatePicker(context);
      case "tk-file-upload":
        return renderFileUpload(context);
      case "tk-image":
        return renderImage(context);
      case "tk-image-upload":
        return renderImageUpload(context);
      case "tk-select":
        return renderSelect(context);
      case "tk-textarea":
        return renderTextArea(context);
      case "tk-timepicker":
        return renderTimePicker(context);
      case "tk-textfield":
        return renderTextField(context);
      case "tk-typography":
        return renderTypographyControl(context);
      default:
        return renderTextField(context);
    }
    return nothing;
  }

  private openInPlacePopup(key: string, event: MouseEvent): void {
    event.preventDefault();
    const button = event.currentTarget as HTMLElement;
    const alignment = button.getBoundingClientRect().x > window.innerWidth / 2 ? "right-aligned" : "left-aligned";
    this.openInPlacePopups = new Map(this.openInPlacePopups).set(key, alignment);
    const closeWhenClickOutside = (clickEvent: MouseEvent): void => {
      const path = clickEvent.composedPath();
      const popup = this.renderRoot.querySelector(`[data-inplace-popup="${CSS.escape(key)}"]`);
      if (!path.includes(button) && !(popup && path.includes(popup))) {
        const remaining = new Map(this.openInPlacePopups);
        remaining.delete(key);
        this.openInPlacePopups = remaining;
        window.removeEventListener("click", closeWhenClickOutside);
      }
    };
    window.addEventListener("click", closeWhenClickOutside);
  }

  private async uploadBoundFile(
    file: File,
    control: ViewMetaControl,
    target: VmObject | undefined,
    column: string | undefined,
    writable: boolean
  ): Promise<void> {
    const state = this.viewState;
    const targetId = control.attributes.id;
    if (!state || !target || !column || !targetId || !writable) {
      throw new Error("This upload control is not bound to an editable Turnkey attribute.");
    }

    const maxSize = Number(control.attributes.maxsize);
    if (Number.isFinite(maxSize) && maxSize > 0 && file.size > maxSize) {
      const message = `${file.name} is larger than ${maxSize} bytes and cannot be uploaded.`;
      this.setUploadState(state.vmId, target.vmClassId, targetId, {
        fileName: file.name,
        progress: 0,
        uploading: false,
        error: message
      });
      throw new Error(message);
    }

    const generation = this.routeGeneration;
    this.setUploadState(state.vmId, target.vmClassId, targetId, {
      fileName: file.name,
      progress: 0,
      uploading: true
    });
    try {
      await this.transport.uploadFile(
        state.vmId,
        targetId,
        target.vmClassId,
        file,
        progress => this.setUploadState(state.vmId, target.vmClassId, targetId, {
          fileName: file.name,
          progress,
          uploading: true
        })
      );
      this.setUploadState(state.vmId, target.vmClassId, targetId, {
        fileName: file.name,
        progress: 100,
        uploading: false
      });
      this.notify(`${file.name} uploaded`, "attach_file");
      if (this.viewState === state && this.routeGeneration === generation) {
        window.clearTimeout(this.pollTimer);
        void this.poll(generation);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.setUploadState(state.vmId, target.vmClassId, targetId, {
        fileName: file.name,
        progress: 0,
        uploading: false,
        error: message
      });
      throw error;
    }
  }

  private setUploadState(
    vmId: string,
    vmClassId: string,
    targetId: string,
    uploadState: UploadState
  ): void {
    const uploadStates = new Map(this.uploadStates);
    uploadStates.set(`${vmId}:${vmClassId}:${targetId}`, uploadState);
    this.uploadStates = uploadStates;
  }

  private spanSize(rawValue: string | undefined): number {
    if (rawValue === undefined || rawValue.trim() === "") {
      return 1;
    }
    const span = Number(rawValue);
    return Number.isFinite(span) && span > 0 ? span : 1;
  }

  private componentWrapperStyle(
    wrapperStyle: string,
    minSize: LitComponentContext["minSize"]
  ): string {
    // The server's wrapper style already carries the min-width/min-height Angular applies; re-adding
    // VMColWidth*ColSpan here made controls (e.g. 750px) wider than in Angular and wrapped flex columns.
    return [
      wrapperStyle,
      !/(^|;)\s*min-height\s*:/.test(wrapperStyle) && minSize.height > 0 ? `min-height:${minSize.height}px` : ""
    ].filter(Boolean).join(";");
  }

  private dateInputValue(value: Date): string {
    const pad = (part: number) => String(part).padStart(2, "0");
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
  }

  private renderObject(object: VmObject) {
    const entries = Object.entries(object.attributes)
      .filter(([name]) => name !== "VMClassId");
    if (entries.length === 0) {
      return nothing;
    }
    return html`
      <section>
        <h2>${object.className} <span>(${object.id})</span></h2>
        <dl>
          ${entries.map(([name, value]) => html`
            <dt>${name}</dt>
            <dd>${this.renderValue(object, name, value)}</dd>
          `)}
        </dl>
      </section>
    `;
  }

  private renderViewLoading(): TemplateResult {
    const context: ViewLoadingContext = { viewName: this.route.viewName };
    const reference = resolveRuntimeOverride("ViewLoading", document.baseURI);
    const status = this.runtimeComponentStatuses.get(this.runtimeStatusKey(reference));
    if (status?.state === "loaded") {
      return html`${renderRuntimeComponent(reference, context)}`;
    }
    if (status?.state === "failed") {
      return this.renderMissingComponent("ViewLoading", status.fileUrl, status.error);
    }
    return renderStandardViewLoading(context);
  }

  private renderViewContent(): TemplateResult {
    if (!this.viewReady) {
      return html`<div class="view-loading-area">${this.renderViewLoading()}</div>`;
    }
    return this.viewDescription
      ? html`<section id="viewmodelSection" vmname=${this.route.viewName} class="view-canvas ${this.viewDescription.rootClassName}">
          ${this.viewDescription.overrideLayout
            ? this.renderOverrideNodes(this.viewDescription.overrideLayout)
            : this.viewDescription.controls.map(control => this.renderMetaControl(control))}
        </section>`
      : html`<section><h2>${this.route.viewName}</h2><dl><dt>View metadata</dt><dd>Loading view description…</dd></dl></section>`;
  }

  private renderOverrideNodes(
    nodes: readonly ViewLayoutNode[],
    row?: VmObject,
    isGridCell = false,
    beforeAction?: () => void,
    recurseTemplate?: readonly ViewMetaControl[],
    svgRoot = false,
    actionBinding?: OverrideActionBinding
  ): TemplateResult {
    const owner = row ?? this.viewState?.root;
    return renderOverrideLayout(
      nodes,
      control => this.renderMetaControl(control, row, isGridCell, beforeAction, recurseTemplate),
      column => readOverrideColumn(owner, column),
      (column, template) => {
        if (!owner || !Object.prototype.hasOwnProperty.call(owner.attributes, column)) {
          if (owner?.id === NULL_EXTERNAL_ID) {
            return nothing;
          }
          throw new OverrideBindingError(`Override list "${column}" is unavailable on ${owner?.vmClassId ?? "the current object"}.`);
        }
        if (!Array.isArray(owner.attributes[column])) {
          throw new OverrideBindingError(`Override list "${column}" must be a collection on ${owner.vmClassId}.`);
        }
        const collection = this.viewState?.getCollection(owner.vmClassId, column);
        if (!collection) {
          throw new OverrideBindingError(`Override list "${column}" has no view state.`);
        }
        const root = template[0];
        const templateIsSvg = root?.kind === "element" && root.svg;
        return repeat(collection, item => item.vmClassId, item =>
          this.renderOverrideNodes(template, item, isGridCell, () => {
            beforeAction?.();
            this.selectCollectionRow(item, owner.vmClassId, column);
          }, recurseTemplate, templateIsSvg));
      },
      svgRoot,
      (control, error, template) => {
        if (!control || error) {
          return html`<span class="status error" role="alert">${error ?? "Override action metadata is missing."}</span>`;
        }
        return this.renderMetaControl(control, row, isGridCell, beforeAction, recurseTemplate, false, context =>
          this.renderOverrideNodes(template, row, isGridCell, beforeAction, recurseTemplate, false, {
            disabled: !context.enabled || context.actionExecuting,
            onClick: event => {
              if (context.enabled && !context.actionExecuting
                && event.currentTarget instanceof HTMLButtonElement && !event.currentTarget.disabled) {
                void context.executeAction(control.attributes.AbstractAction || control.attributes.BindInfoColumn, event);
              }
            }
          }));
      },
      actionBinding
    );
  }

  private renderControlChildren(
    control: ViewMetaControl,
    row?: VmObject,
    isGridCell = false,
    beforeAction?: () => void,
    recurseTemplate?: readonly ViewMetaControl[]
  ): TemplateResult {
    const render = (child: ViewMetaControl) =>
      this.renderMetaControl(child, row, isGridCell, beforeAction, recurseTemplate);
    return control.overrideLayout
      ? this.renderOverrideNodes(control.overrideLayout, row, isGridCell, beforeAction, recurseTemplate)
      : html`${control.layoutChildren.map(render)}`;
  }

  private renderStatusMessage(): TemplateResult {
    const hidden = /^OK(?:\b|:)/i.test(this.statusMessage.trim());
    return html`<div class="status notice" role="status" ?hidden=${hidden}>${this.statusMessage}</div>`;
  }

  private renderNavbarToggle(): TemplateResult {
    return html`<button type="button" class="navbar__toggle navbar__toggle--default" aria-label="Toggle menu"
      aria-expanded=${this.navbarMenuOpen} @click=${() => { this.navbarMenuOpen = !this.navbarMenuOpen; }}>
      <span class="mi">more_vert</span>
    </button>`;
  }

  private navbarWrapperClass(): string {
    return this.navbarDesktop || this.navbarMenuOpen ? "navbar__wrapper collapse in" : "navbar__wrapper collapse";
  }

  private readonly handleNavbarWrapperClick = (event: MouseEvent): void => {
    const target = event.target as Element | null;
    if (!this.navbarDesktop && target?.closest("button.navbar__link:not([aria-haspopup]), button.dropdown__link, a.navbar__link")) {
      this.navbarMenuOpen = false;
    }
  };

  private renderActionToggle(): TemplateResult | typeof nothing {
    const context: LeftSideToggleContext = {
      available: this.leftActionGroups().length > 0 && !this.viewDescription?.hideSidebar,
      open: this.actionPanelOpen,
      mobileViewport: this.mobileViewport,
      onToggle: () => this.toggleActionPanel()
    };
    return this.renderHeaderPart("LeftSideToggle", context, renderLeftSideToggle);
  }

  private renderHeaderPart<T>(
    name: string,
    context: T,
    standard: (context: T) => TemplateResult | typeof nothing
  ): TemplateResult | typeof nothing {
    const reference = resolveRuntimeOverride(name, document.baseURI);
    const status = this.runtimeComponentStatuses.get(this.runtimeStatusKey(reference));
    if (status?.state === "loaded") {
      return renderRuntimeComponent(reference, context);
    }
    if (status?.state === "failed") {
      return this.renderMissingComponent(name, status.fileUrl, status.error);
    }
    return standard(context);
  }

  private renderApplicationName(): TemplateResult | typeof nothing {
    const context: ApplicationNameContext = {
      name: this.globalMenu?.applicationName || "MDriven Turnkey",
      homeUrl: `${new URL("./", document.baseURI).pathname}#/Index`
    };
    return this.renderHeaderPart("ApplicationName", context, renderApplicationName);
  }

  private renderHeaderSpace(): TemplateResult {
    const context: HeaderSpaceContext = {
      applicationName: this.globalMenu?.applicationName || "MDriven Turnkey",
      viewName: this.route.viewName
    };
    return html`<div class="navbar__space">${this.renderHeaderPart("HeaderSpace", context, renderHeaderSpace)}</div>`;
  }

  private sidebarVariables(): { vmClassId: string; attributes: Record<string, unknown> } | undefined {
    const state = this.viewState;
    return state ? state.getReference(state.root.attributes.VM_Variables) : undefined;
  }

  private toggleActionPanel(): void {
    this.actionPanelOpen = !this.actionPanelOpen;
    if (this.mobileViewport) {
      return;
    }
    this.syncedSidebarMemory = this.actionPanelOpen;
    const variables = this.sidebarVariables();
    if (variables) {
      this.queueUpdate(variables.vmClassId, "__UserSidebarShowMemory", this.actionPanelOpen);
    }
  }

  // Server variable __UserSidebarShowMemory remembers the user's choice across reloads.
  private syncSidebarMemory(): void {
    if (this.mobileViewport) {
      return;
    }
    const memory = this.sidebarVariables()?.attributes.__UserSidebarShowMemory;
    if (typeof memory === "boolean" && memory !== this.syncedSidebarMemory) {
      this.syncedSidebarMemory = memory;
      this.actionPanelOpen = memory;
    }
  }

  private handleActionPanelKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.mobileViewport && this.actionPanelOpen) {
      this.actionPanelOpen = false;
    }
  }

  private constraintMessages(category: "Errors" | "Warnings" | "Infos"): string[] {
    return this.dataErrors.get(`${this.viewState?.vmId ?? ""}:${category}`) ?? [];
  }

  private renderConstraints(): TemplateResult | typeof nothing {
    const groups = [
      { key: "Errors", css: "error", icon: "error", singular: "Error" },
      { key: "Warnings", css: "warning", icon: "warning", singular: "Warning" },
      { key: "Infos", css: "info", icon: "info", singular: "Info" }
    ] as const;
    const present = groups.map(group => ({ ...group, messages: this.constraintMessages(group.key) }))
      .filter(group => group.messages.length > 0);
    const count = present.reduce((sum, group) => sum + group.messages.length, 0);
    if (count === 0) {
      return nothing;
    }
    const cardClass = present[0].css;
    const docked = this.leftActionGroups().length > 0 && this.viewDescription?.hideSidebar !== true && !this.mobileViewport;
    return html`
      <div class="constraints ${docked ? 'docked' : ''}">
        ${this.constraintsOpen ? html`<div class="constraints-panel" role="dialog" aria-label="Validation errors">
          ${present.map(group => html`<div class="constraints-group ${group.css}">
            <div class="constraints-title"><span class="material-icons mi" aria-hidden="true">${group.icon}</span>
              ${group.messages.length === 1 ? group.singular : `${group.singular}s`}</div>
            ${group.messages.map(message => html`<div class="constraints-message"><span class="material-icons mi" aria-hidden="true">radio_button_checked</span>${message}</div>`)}
          </div>`)}
        </div>` : nothing}
        <button type="button" class="validation-card ${cardClass}" aria-expanded=${this.constraintsOpen}
          @click=${() => { this.constraintsOpen = !this.constraintsOpen; }}>
          <span class="material-icons mi" aria-hidden="true">warning_amber</span>
          <span class="validation-card__content"><span class="validation-card__title">${count} ${count === 1 ? "issue" : "issues"}</span>${docked ? html`<span class="validation-card__subtitle">click to see details</span>` : nothing}</span>
        </button>
      </div>`;
  }

  private renderWorkspace(content: TemplateResult): TemplateResult {
    const hideSidebar = this.viewDescription?.hideSidebar === true;
    const hasActions = this.leftActionGroups().length > 0 && !hideSidebar;
    return html`
      <div class="workspace-shell">
        <button type="button" class="action-panel-backdrop" aria-label="Close view actions"
          tabindex="-1" ?hidden=${!hasActions || !this.mobileViewport || !this.actionPanelOpen}
          @click=${() => { this.actionPanelOpen = false; }}></button>
        <div class="view-workspace ${this.actionPanelOpen && hasActions ? "actions-open" : "actions-closed"}">
          ${this.renderLeftActions()}
          <div id="viewmodelWrapper" class="view-content">${this.renderToolbar()}${content}</div>
        </div>
        ${this.renderConstraints()}
      </div>
    `;
  }

  private openModalInOwnWindow(): void {
    const url = new URL(viewRouteHash(this.route.viewName, this.route.objectId), document.baseURI);
    window.open(url.toString(), "_blank");
  }

  // Pins the centered dialog to explicit left/top so it can be dragged and natively resized from its corner.
  private pinDialog(dialog: HTMLDialogElement): void {
    if (dialog.dataset.pinned) {
      return;
    }
    const rect = dialog.getBoundingClientRect();
    dialog.dataset.pinned = "true";
    Object.assign(dialog.style, {
      margin: "0",
      inset: "auto",
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`
    });
  }

  private startModalDrag(event: PointerEvent): void {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) {
      return;
    }
    const header = event.currentTarget as HTMLElement;
    const dialog = header.closest("dialog") as HTMLDialogElement;
    this.pinDialog(dialog);
    const startX = event.clientX - dialog.offsetLeft;
    const startY = event.clientY - dialog.offsetTop;
    header.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => {
      const left = Math.min(Math.max(e.clientX - startX, 0), window.innerWidth - 48);
      const top = Math.min(Math.max(e.clientY - startY, 0), window.innerHeight - 32);
      dialog.style.left = `${left}px`;
      dialog.style.top = `${top}px`;
    };
    const end = () => {
      header.removeEventListener("pointermove", move);
      header.removeEventListener("pointerup", end);
      header.removeEventListener("pointercancel", end);
    };
    header.addEventListener("pointermove", move);
    header.addEventListener("pointerup", end);
    header.addEventListener("pointercancel", end);
  }

  private renderModalDialog(): TemplateResult {
    return html`<dialog class="view-dialog" aria-label=${this.viewDescription?.name ?? this.route.viewName}
      @pointerdown=${(event: PointerEvent) => {
        // A press on the dialog itself (not a child) is the native resize grip.
        if (event.target === event.currentTarget) {
          this.pinDialog(event.currentTarget as HTMLDialogElement);
        }
      }}
      @cancel=${(event: Event) => {
        event.preventDefault();
        void this.closeModal(false);
      }}>
      <div class="modal-header" @pointerdown=${(event: PointerEvent) => this.startModalDrag(event)}>
        <button type="button" class="modal-header__button" title="Open in own window" aria-label="Open in own window"
          @click=${() => this.openModalInOwnWindow()}><span class="mi" aria-hidden="true">open_in_new</span></button>
        <button type="button" class="modal-header__button" title="Cancel" aria-label="Close"
          @click=${() => void this.closeModal(false)}><span class="mi" aria-hidden="true">close</span></button>
      </div>
      ${this.renderErrorBanner()}
      <div class="view-workspace">
        <div class="view-content">${this.renderViewContent()}</div>
      </div>
      ${this.renderStatusMessage()}
      <footer class="modal-actions">
        ${this.appInfo?.IsDirty === true
          ? html`<button type="button" @click=${() => void this.closeModal(false)}>Cancel</button>`
          : nothing}
        <button type="submit" ?disabled=${!this.modalOkEnabled}
          @click=${() => void this.closeModal(true)}>OK</button>
      </footer>
    </dialog>`;
  }

  private get modalOkEnabled(): boolean {
    const state = this.viewState;
    if (!state) {
      return false;
    }
    const status = state.getReference(state.root.attributes.VM_Status);
    return status?.attributes.ModalOk_Enable === true;
  }

  private renderParentView(parent: ViewSessionSnapshot): TemplateResult {
    const popup = this.captureViewSession();
    this.restoreViewSession(parent);
    const background = html`
      <header class="navbar ${this.navbarDesktop ? "navbar--desktop" : ""}" @keydown=${this.handleActionPanelKeydown} ?hidden=${this.viewDescription?.hideMenubar === true}>
        <div class="navbar__header">
          ${this.renderActionToggle()}
          ${this.renderApplicationName()}
          ${this.renderNavbarToggle()}
        </div>
        <div class=${this.navbarWrapperClass()} @click=${this.handleNavbarWrapperClick}>
          ${this.renderGlobalMenu()}
          ${this.renderHeaderSpace()}
          ${this.renderLoginSection()}
        </div>
      </header>
      <main @keydown=${this.handleActionPanelKeydown}>
        ${this.renderErrorBanner()}
        ${this.renderWorkspace(this.renderViewContent())}
        ${this.renderStatusMessage()}
      </main>
    `;
    this.restoreViewSession(popup);
    return background;
  }

  protected render() {
    const objects = this.viewState?.allObjects ?? [];
    if (this.activeModal?.action.IsPopUp) {
      const position = this.activeModal.popupPosition ?? { x: 16, y: 16 };
      const popupX = Math.max(0, position.x);
      const popupY = Math.max(0, position.y);
      return html`
        ${this.renderMetadataStyles()}
        ${this.renderParentView(this.activeModal.parent)}
        <div class="popup-backdrop" tabindex="-1" style=${`--popup-x:${popupX}px;--popup-y:${popupY}px`}
          @click=${(event: MouseEvent) => {
            if (event.target === event.currentTarget) {
              void this.closeModal(true);
            }
          }} @keydown=${(event: KeyboardEvent) => {
            if (event.key === "Escape") {
              void this.closeModal(true);
            }
          }}>
          <section class="popup-panel" role="dialog" aria-modal="false"
            aria-label=${this.viewDescription?.name ?? this.route.viewName}>
            <div class="modal-header">
              <button type="button" class="modal-header__button" title="Close" aria-label="Close"
                @click=${() => void this.closeModal(true)}><span class="mi" aria-hidden="true">close</span></button>
            </div>
            ${this.renderErrorBanner()}
            <div class="view-workspace">
              <div class="view-content">${this.renderViewContent()}</div>
            </div>
            ${this.renderStatusMessage()}
          </section>
        </div>
      `;
    }

    if (this.activeModal) {
      return html`
        ${this.renderMetadataStyles()}
        ${this.renderParentView(this.activeModal.parent)}
        ${this.renderModalDialog()}
      `;
    }

    return html`
      ${this.renderMetadataStyles()}
      <header class="navbar ${this.navbarDesktop ? "navbar--desktop" : ""}" ?hidden=${this.activeModal !== undefined || this.viewDescription?.hideMenubar === true}>
        <div class="navbar__header">
          ${this.activeModal ? nothing : this.renderActionToggle()}
          ${this.renderApplicationName()}
          ${this.renderNavbarToggle()}
        </div>
        <div class=${this.navbarWrapperClass()} @click=${this.handleNavbarWrapperClick}>
          ${this.renderGlobalMenu()}
          ${this.renderHeaderSpace()}
          ${this.renderLoginSection()}
        </div>
      </header>
      <main @keydown=${this.handleActionPanelKeydown} @tk-notify=${(event: CustomEvent<{ message: string; icon?: string }>) =>
        this.notify(event.detail.message, event.detail.icon)} @click=${(event: MouseEvent) => {
        this.lastPopupClickPosition = { x: event.clientX, y: event.clientY };
        this.rowContextMenu = undefined;
        this.seekerMoreMenu = undefined;
      }}>
        ${this.activeModal ? nothing : this.renderErrorBanner()}
        ${this.activeModal
          ? this.renderModalDialog()
          : this.renderWorkspace(this.renderViewContent())}
        ${this.route.debug ? objects.map(object => this.renderObject(object)) : nothing}
        ${this.route.debug ? html`<pre>${JSON.stringify(objects, null, 2)}</pre>` : nothing}
        ${this.activeModal ? nothing : this.renderStatusMessage()}
      </main>
    `;
  }

  private async loadGlobalMenu(): Promise<void> {
    const version = this.metadataVersion;
    try {
      const xml = await this.transport.getGlobalActionsMeta();
      if (version !== this.metadataVersion) {
        return;
      }
      this.globalMenu = parseGlobalMenu(xml);
      this.requestUpdate();
    } catch (error) {
      if (version === this.metadataVersion) {
        this.showError(error);
      }
    }
  }

  // Sub-menus open on hover (a Lit-only extension) and close shortly after the pointer leaves.
  private readonly submenuCloseTimers = new WeakMap<HTMLElement, number>();

  private readonly handleSubmenuPointerEnter = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      return;
    }
    const container = event.currentTarget as HTMLElement;
    window.clearTimeout(this.submenuCloseTimers.get(container));
    const parent = container.parentElement;
    for (const sibling of parent?.querySelectorAll<HTMLElement>(":scope > .dropdown.open") ?? []) {
      if (sibling !== container) {
        sibling.classList.remove("open");
      }
    }
    if (!container.classList.contains("open")) {
      container.querySelector<HTMLElement>(":scope > button")?.click();
    }
  };

  private readonly handleSubmenuPointerLeave = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      return;
    }
    const container = event.currentTarget as HTMLElement;
    this.submenuCloseTimers.set(container, window.setTimeout(() => container.classList.remove("open"), 250));
  };

  // The Turnkey stylesheets show a drop-down while its container carries the "open" class.
  private handleGlobalMenuToggle(event: Event): void {
    const container = (event.currentTarget as HTMLElement).parentElement;
    if (!container) {
      return;
    }
    const open = !container.classList.contains("open");
    const nav = container.closest("nav[aria-label='Global menu']");
    if (open && nav) {
      for (const menu of nav.querySelectorAll<HTMLElement>(".dropdown.open")) {
        if (menu !== container && !menu.contains(container)) {
          menu.classList.remove("open");
        }
      }
    }
    container.classList.toggle("open", open);
    if (open) {
      // Menus taller than the window scroll instead of running off screen.
      setTimeout(() => {
        const menu = container.querySelector<HTMLElement>(":scope > .dropdown__menu");
        if (menu) {
          menu.style.maxHeight = "";
          menu.style.overflowY = "";
          menu.style.overflowX = "";
          if (menu.classList.contains("dropdown--nested")) {
            // Fixed positioning lets a nested menu escape its scrolling parent's clipping.
            const anchor = container.getBoundingClientRect();
            const width = menu.offsetWidth;
            const left = anchor.right + width <= window.innerWidth ? anchor.right : Math.max(0, anchor.left - width);
            menu.style.position = "fixed";
            menu.style.left = `${left}px`;
            menu.style.top = `${anchor.top}px`;
            menu.style.marginLeft = "0";
            menu.style.marginTop = "0";
          }
          const available = window.innerHeight - menu.getBoundingClientRect().top - 8;
          if (menu.scrollHeight > available) {
            menu.style.maxHeight = `${Math.max(available, 120)}px`;
            menu.style.overflowY = "auto";
            menu.style.overflowX = "hidden";
          }
        }
      }, 0);
    }
  }

  // Pointer events from inside the shadow root are retargeted to the host, so use the composed path.
  private readonly handleOutsideMenuPointerDown = (event: PointerEvent): void => {
    const insideMenu = event.composedPath().some(node =>
      node instanceof HTMLElement && node.matches("nav[aria-label='Global menu']"));
    if (!insideMenu) {
      this.closeGlobalMenus();
    }
  };

  private readonly handleGlobalMenuEscape = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      this.closeGlobalMenus();
    }
  };

  private closeGlobalMenus(): void {
    this.renderRoot.querySelectorAll<HTMLElement>("nav[aria-label='Global menu'] .dropdown.open")
      .forEach(menu => menu.classList.remove("open"));
  }

  // Login/register (or user and log out) markup is supplied by the server, as in the Angular and Blazor clients.
  @state() private loginMarkup = "";

  private async loadLoginSection(): Promise<void> {
    try {
      const response = await fetch(new URL("../turnkey/LoginSectionPartial", document.baseURI).toString(), { credentials: "same-origin" });
      if (response.ok) {
        this.loginMarkup = (await response.text()).trim();
      }
    } catch (error) {
      console.error("Turnkey login section failed to load", error);
    }
  }

  // Send the user back to the current Lit page (including the #/View/Id route) after login or register.
  private applyLoginReturnUrl(): void {
    const returnUrl = `${window.location.pathname}${window.location.hash}`;
    const links = this.renderRoot.querySelectorAll<HTMLAnchorElement>(".login-section a[href]");
    for (const link of links) {
      const url = new URL(link.getAttribute("href") ?? "", window.location.origin);
      if (!/\/account\/(login|register)$/i.test(url.pathname)) {
        continue;
      }
      url.searchParams.set("ReturnUrl", returnUrl);
      link.setAttribute("href", `${url.pathname}${url.search}`);
    }
  }

  private renderLoginSection(): TemplateResult | typeof nothing {
    const context: LoginSectionContext = {
      markup: this.loginMarkup,
      returnUrl: `${window.location.pathname}${window.location.hash}`,
      onClick: this.handleLoginSectionClick
    };
    return this.renderHeaderPart("LoginSection", context, renderLoginSection);
  }

  // The server markup logs out with javascript:document.getElementById(...), which cannot see into the shadow root.
  private readonly handleLoginSectionClick = (event: MouseEvent): void => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href^='javascript:']");
    if (!link) {
      return;
    }
    event.preventDefault();
    if (link.getAttribute("href")?.includes("logoutForm")) {
      const root = link.getRootNode();
      if (root instanceof Document || root instanceof ShadowRoot) {
        root.querySelector<HTMLFormElement>("#logoutForm")?.submit();
      }
    }
  };

  private renderGlobalMenu(): TemplateResult | typeof nothing {
    const context: GlobalActionsContext = {
      items: this.globalMenu?.items ?? [],
      actionStatus: this.globalActionStatus,
      onAction: item => {
        if (!this.navbarDesktop) {
          this.navbarMenuOpen = false;
        }
        return this.executeGlobalAction(item);
      },
      onMenuToggle: event => this.handleGlobalMenuToggle(event),
      onSubmenuPointerEnter: this.handleSubmenuPointerEnter,
      onSubmenuPointerLeave: this.handleSubmenuPointerLeave
    };
    return this.renderHeaderPart("GlobalActions", context, current =>
      this.globalMenu && !this.viewDescription?.hideMenubar ? renderGlobalActions(current) : nothing
    );
  }

  private async executeGlobalAction(item: GlobalMenuItem): Promise<void> {
    if (!item.actionName) {
      return;
    }
    this.closeGlobalMenus();
    try {
      if (!await this.saveBeforeLeaving()) {
        return;
      }
      const result = await this.transport.openGlobalAction(item.actionName);
      const separator = result.indexOf("¤");
      const vmClassId = separator < 0 ? "" : result.slice(separator + 1).trim();
      const vmClassIdSeparator = vmClassId.indexOf(";");
      if (vmClassIdSeparator < 0) {
        throw new TypeError(`Turnkey returned an invalid destination for global action ${item.actionName}`);
      }
      const objectId = vmClassId.slice(0, vmClassIdSeparator);
      const viewName = vmClassId.slice(vmClassIdSeparator + 1);
      const destination = `${encodeURIComponent(viewName)}/${encodeURIComponent(objectId)}`;
      if (item.newTab) {
        window.open(`${window.location.pathname}#/${destination}`, "_blank", "noopener");
      } else {
        window.location.hash = `#/${destination}`;
      }
    } catch (error) {
      this.showError(error);
    }
  }
}
