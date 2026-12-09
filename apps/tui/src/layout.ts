export type FocusArea = "sidebar" | "chat" | "composer" | "inspector";

export interface PaneLayout {
  sidebar: "hidden" | "docked" | "full";
  chat: boolean;
  inspector: "hidden" | "docked" | "full";
  sidebarWidth: number;
  inspectorWidth: number;
}

const CHAT_MIN_WIDTH = 44;

/**
 * Fits the open panes into the terminal width. Panes that do not fit give way to the focused
 * one; when even one docked pane leaves too little room for chat, the focused pane fills the
 * screen instead of squeezing chat.
 */
export function computeLayout(input: {
  width: number;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  focus: FocusArea;
}): PaneLayout {
  const { width, focus } = input;
  const sidebarWidth = width >= 160 ? 36 : width >= 120 ? 32 : 28;
  const inspectorWidth = Math.max(40, Math.min(90, Math.floor(width * 0.4)));

  let sidebar = input.sidebarOpen;
  let inspector = input.inspectorOpen;
  const room = () =>
    (sidebar ? sidebarWidth : 0) + (inspector ? inspectorWidth : 0) + CHAT_MIN_WIDTH;

  if (sidebar && inspector && room() > width) {
    if (focus === "sidebar") inspector = false;
    else sidebar = false;
  }

  if (room() > width) {
    if (sidebar && focus === "sidebar") {
      return { sidebar: "full", chat: false, inspector: "hidden", sidebarWidth, inspectorWidth };
    }
    if (inspector && focus === "inspector") {
      return { sidebar: "hidden", chat: false, inspector: "full", sidebarWidth, inspectorWidth };
    }
    sidebar = false;
    inspector = false;
  }

  return {
    sidebar: sidebar ? "docked" : "hidden",
    chat: true,
    inspector: inspector ? "docked" : "hidden",
    sidebarWidth,
    inspectorWidth,
  };
}
