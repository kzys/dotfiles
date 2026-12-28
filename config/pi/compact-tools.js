import { Box, Container, Text, TruncatedText } from "@earendil-works/pi-tui";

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

/** Draws each tool call on one line until tools are expanded, which shows
 * them as pi does otherwise, but mostly without the padding above and
 * below. The tool's own renderers run even when what they return isn't
 * shown, since they start and stop the timer of a running command. */
export default function (pi) {
  pi.registerToolRenderer((name, next) => {
    const base = next() ?? {};

    /** Returns component on the background pi gives a call in this state,
     * unless the tool draws its own. */
    const framed = (component, theme, context) => {
      if (base.renderShell === "self") return component;
      const color = context.isPartial ? "toolPendingBg" : context.isError ? "toolErrorBg" : "toolSuccessBg";
      const box = new Box(context.outputPad, 0, (text) => theme.bg(color, text));
      box.addChild(component);
      return box;
    };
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
        return new TruncatedText(`${mark(theme, context)} ${title} ${theme.fg("muted", summary(args))}`, context.outputPad, 0);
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
