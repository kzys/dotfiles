import { Box, Container, Text, TruncatedText } from "@earendil-works/pi-tui";

const RESET = "\x1b[0m";

/** Returns what a call with args is about, on one line: its command, search
 * pattern, path or address, or else all of args. */
function summary(args) {
  const text = args?.command ?? args?.pattern ?? args?.path ?? args?.address ?? JSON.stringify(args) ?? "";
  // Control characters include newlines and what starts escape sequences.
  return String(text).replaceAll(process.env.HOME, "~").replace(/[\x00-\x20\x7f]+/g, " ").trim();
}

function mark(theme, context) {
  if (context.isPartial) return theme.fg("muted", "…");
  return context.isError ? theme.fg("error", "✗") : theme.fg("success", "✓");
}

/** Returns component on the background pi gives a call in this state. */
function onBackground(component, theme, context) {
  const color = context.isPartial ? "toolPendingBg" : context.isError ? "toolErrorBg" : "toolSuccessBg";
  // Cutting a line short resets its style, and so the background.
  const paint = (text) => text.split(RESET).map((part) => theme.bg(color, part)).join(RESET);
  const box = new Box(context.outputPad, 0, paint);
  box.addChild(component);
  return box;
}

/** Draws each tool call on one line until tools are expanded, which shows
 * them as pi does otherwise, but mostly without the padding above and
 * below. The tool's own renderers run even when what they return isn't
 * shown, since they start and stop the timer of a running command. */
export default function (pi) {
  pi.registerToolRenderer((name, next) => {
    const base = next() ?? {};

    // Some tools, such as edit, draw their own background.
    const framed = base.renderShell === "self" ? (component) => component : onBackground;
    // A tool's renderer may reuse what it returned last, which here is
    // wrapped in something else.
    const own = (context) => ({ ...context, lastComponent: undefined });

    return {
      // Without this, pi pads every call above and below.
      renderShell: "self",
      renderCall(args, theme, context) {
        const title = theme.fg("toolTitle", theme.bold(name));
        const call = base.renderCall?.(args, theme, own(context)) ??
          new Text(`${title}\n${theme.fg("muted", JSON.stringify(args, null, 2))}`, 0, 0);
        if (context.expanded) return framed(call, theme, context);
        const line = new TruncatedText(`${mark(theme, context)} ${title} ${theme.fg("muted", summary(args))}`);
        return onBackground(line, theme, context);
      },
      renderResult(result, options, theme, context) {
        const output = () => result.content.filter((c) => c.type === "text").map((c) => c.text).join("\n")
          // All control characters but tabs and newlines.
          .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
        const component = base.renderResult?.(result, options, theme, own(context)) ??
          new Text(theme.fg("toolOutput", output()), 0, 0);
        return options.expanded ? framed(component, theme, context) : new Container();
      },
    };
  });
}
