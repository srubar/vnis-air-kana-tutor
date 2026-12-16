// App shell: top bar (mode, input, pen detector, menu) and the screens.
import type { PenDetectorId, Script } from "../core/types.ts";
import type { AppContext, InputMode, PracticeMode } from "./context.ts";
import { h } from "./dom.ts";
import { PracticeView, type SessionSummary } from "./practiceView.ts";
import { aboutView, dataView, masteryView, settingsView, summaryView } from "./views.ts";
import { installDebug } from "./debugOverlay.ts";

type ScriptChoice = Script | "both";
const scriptChoice = (scripts: readonly Script[]): ScriptChoice => (scripts.length === 1 ? scripts[0] : "both");

type Screen = "practice" | "summary" | "progress" | "settings" | "data" | "about";

export class App {
  private readonly practice: PracticeView;
  private readonly main: HTMLElement;
  private readonly menu: HTMLElement;
  private readonly detectorSelect: HTMLSelectElement;
  private readonly scriptSelect: HTMLSelectElement;
  private screen: Screen = "practice";
  private lastSummary: SessionSummary | null = null;

  constructor(private readonly ctx: AppContext, root: HTMLElement) {
    this.practice = new PracticeView(ctx);
    this.practice.onSessionEnd = (summary) => {
      this.lastSummary = summary;
      void this.show("summary");
    };
    const select = <T extends string>(value: T, options: [T, string][], onchange: (v: T) => void, label: string): HTMLSelectElement =>
      h("select", { "aria-label": label, onchange: ((e: Event) => onchange((e.target as HTMLSelectElement).value as T)) as EventListener },
        options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)));
    const modeSelect = select<PracticeMode>(ctx.prefs.mode, [["guided", "Learn (guided)"], ["free", "Review (free)"], ["challenge", "Timed challenge"]], (mode) => this.setPrefs({ mode }), "Mode");
    const inputSelect = select<InputMode>(ctx.prefs.input, [["pointer", "Touch / mouse"], ["air", "Air (camera)"]], (input) => this.setPrefs({ input }), "Input");
    this.detectorSelect = select<PenDetectorId>(ctx.prefs.detector, [["pinch", "Pinch"], ["twoFinger", "Two-finger"], ["override", "Override (Space)"]], (detector) => this.setPrefs({ detector }), "Pen gesture");
    this.detectorSelect.hidden = ctx.prefs.input !== "air";
    this.scriptSelect = select<ScriptChoice>(scriptChoice(ctx.prefs.scripts), [["hiragana", "Hiragana"], ["katakana", "Katakana"], ["both", "Both scripts"]],
      (choice) => this.setPrefs({ scripts: choice === "both" ? ["hiragana", "katakana"] : [choice] }), "Script");
    const nav = (screen: Screen, label: string): HTMLButtonElement => h("button", { onclick: () => { this.menu.classList.remove("open"); void this.show(screen); } }, label);
    this.menu = h("div", { class: "menu" },
      nav("practice", "Practice"), nav("progress", "Progress"), nav("settings", "Settings"), nav("data", "Data"), nav("about", "About"));
    const menuButton = h("button", { class: "icon-button", "aria-label": "Menu", onclick: () => this.menu.classList.toggle("open") }, "☰");
    const bar = h("header", { class: "topbar" },
      h("button", { class: "brand", onclick: () => void this.show("practice") }, "Air Kana"),
      h("div", { class: "topbar-controls" }, modeSelect, this.scriptSelect, inputSelect, this.detectorSelect),
      h("div", { class: "menu-wrap" }, menuButton, this.menu));
    this.main = h("main", { class: "main" });
    root.replaceChildren(bar, this.main);
    if (ctx.debug) void installDebug(ctx, this.practice);
  }

  async start(): Promise<void> {
    await this.show("practice");
  }

  private async setPrefs(change: Partial<AppContext["prefs"]>): Promise<void> {
    this.ctx.prefs = { ...this.ctx.prefs, ...change };
    this.detectorSelect.hidden = this.ctx.prefs.input !== "air";
    await this.ctx.savePrefs();
    if (this.screen !== "practice") await this.show("practice");
    else await this.practice.prefsChanged();
  }

  async show(screen: Screen): Promise<void> {
    this.screen = screen;
    document.body.dataset.screen = screen;
    if (screen === "practice") {
      // The settings page can change the scripts too.
      this.scriptSelect.value = scriptChoice(this.ctx.prefs.scripts);
      this.main.replaceChildren(this.practice.root);
      this.practice.stage.layout();
      await this.practice.activate();
      return;
    }
    this.practice.deactivate();
    const views: Record<Exclude<Screen, "practice">, () => HTMLElement> = {
      summary: () => summaryView(this.lastSummary!, () => { this.practice.startSession(); void this.show("practice"); }, () => void this.show("progress")),
      progress: () => masteryView(this.ctx),
      settings: () => settingsView(this.ctx, () => this.practice.stage.layout()),
      data: () => dataView(this.ctx),
      about: () => aboutView(this.ctx),
    };
    this.main.replaceChildren(views[screen]());
  }
}
