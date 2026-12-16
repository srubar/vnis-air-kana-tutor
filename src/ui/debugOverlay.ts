// In-app debug overlay, enabled by ?debug: fps, tracker delegate, active pen detector and its
// state, pinch / extension ratios, storage persistence, last errors, the newest debug trace events —
// plus Eruda as an in-page console, because on-device inspection is not always available, and a button
// that saves the in-memory trace as JSON.
import { configVersion } from "../core/config.ts";
import { saveJson } from "../storage/exportImport.ts";
import type { AppContext } from "./context.ts";
import type { PracticeView } from "./practiceView.ts";
import { h } from "./dom.ts";

/** Trace events shown at the bottom of the overlay (message only; the console has the values). */
const OVERLAY_TRACE_LINES = 6;

const fmtBool = (v: boolean | null | undefined): string => (v === null || v === undefined ? "-" : v ? "DOWN" : "up");

export async function installDebug(ctx: AppContext, practice: PracticeView): Promise<void> {
  addEventListener("error", (e) => ctx.logError(`${e.message} @ ${e.filename}:${e.lineno}`));
  addEventListener("unhandledrejection", (e) => ctx.logError(`unhandled: ${String(e.reason)}`));
  try {
    const eruda = (await import("eruda")).default;
    eruda.init();
  } catch (error) {
    ctx.logError(`eruda: ${String(error)}`);
  }
  const panel = h("pre", { class: "debug-overlay" });
  const save = h("button", {
    class: "debug-save",
    onclick: (() => void saveJson({ sessionId: ctx.sessionId, appVersion: ctx.appVersion, savedAt: Date.now(), events: ctx.debugEvents },
      `air-kana-trace-${new Date().toISOString().replace(/[:.]/g, "-")}.json`)) as EventListener,
  }, "Save trace");
  document.body.append(panel, save);
  const render = (): void => {
    const air = practice.airPen;
    const t = practice.lastTelemetry;
    const config = ctx.config(ctx.defaultSource());
    const lines = [
      `input     ${ctx.prefs.input}${ctx.prefs.input === "air" ? ` (${air.detectorId})` : ""}`,
      `tracker   ${air.running ? `${air.tracker.fps} fps · ${air.tracker.delegate}` : "off"}`,
      `frame     ${air.video.videoWidth}×${air.video.videoHeight}`,
      `hand      ${t ? (t.landmarks ? "tracked" : "lost") : "-"}`,
      `pen       raw ${fmtBool(t?.rawDown)} · debounced ${fmtBool(t?.down)}`,
      `signal    ${t?.signal?.toFixed(3) ?? "-"}${t?.detail ? " " + Object.entries(t.detail).map(([k, v]) => `${k}=${v.toFixed(2)}`).join(" ") : ""}`,
      `thresh    pinch ${config.pinch_on}/${config.pinch_off} · finger ${config.finger_extended_on}/${config.finger_extended_off}`,
      ...Object.entries(practice.debugState()).map(([k, v]) => `${k.padEnd(9)} ${v}`),
      `storage   ${ctx.persisted === true ? "persistent" : ctx.persisted === false ? "not persistent" : "unknown"}${ctx.storageError ? " · " + ctx.storageError : ""}`,
      `config    ${configVersion(config)}`,
      `version   ${ctx.appVersion}`,
      ...(air.tracker.lastError ? [`tracker!  ${air.tracker.lastError}`] : []),
      ...ctx.errors.slice(-5).map((e) => `error     ${e}`),
      ...ctx.debugEvents.slice(-OVERLAY_TRACE_LINES).map((e) => `${e.cat.padEnd(9)} ${e.msg}`),
    ];
    panel.textContent = lines.join("\n");
    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);
}
