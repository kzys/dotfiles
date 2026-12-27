// The minimize, maximize and close buttons, for a layout that leaves the
// window's frame to the system ("titlebar": "system") where the system's
// title bar, and its buttons, are hidden. They look like the ones the
// shipped tabs mod draws when the layout has the frame.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, theme, window } from "herdr";

export default class WindowButtons extends View {
  render() {
    const t = theme();
    const button = (id, tooltip, command, icon) => div().id(id).size(26).flex_none().flex().items_center().justify_center()
      .rounded(6).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tooltip).on_click(() => run(command)).child(icon);
    return h_flex().size_full().pr(10).gap(3).items_center().justify_end().bg(t.chrome).border_b(1).border_color(t.border)
      .child(button("minimize", "Minimize", "window.minimize", "−"))
      .child(button("maximize", window()?.maximized ? "Restore" : "Maximize", "window.maximize", "□"))
      .child(button("close", "Close", "window.close", svg("mods/pane/close.svg").size(13)));
  }
}
