import "./ui/styles.css";
import { AppContext } from "./ui/context.ts";
import { App } from "./ui/app.ts";

const ctx = new AppContext();
await ctx.load();
const app = new App(ctx, document.getElementById("app")!);
await app.start();
