export interface TuiTheme {
  id: string;
  name: string;
  bg: string;
  bgPanel: string;
  bgElevated: string;
  bgSelected: string;
  border: string;
  borderFocused: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  accent: string;
  accentText: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  diffAdd: string;
  diffDel: string;
  /** Dims the screen behind modals; the alpha channel blends with what is underneath. */
  backdrop: string;
}

export const TUI_THEMES: Record<string, TuiTheme> = {
  "t3-dark": {
    id: "t3-dark",
    name: "T3 Dark",
    bg: "#0b0d12",
    bgPanel: "#11141c",
    bgElevated: "#181d29",
    bgSelected: "#1f293d",
    border: "#262d3d",
    borderFocused: "#5b8cff",
    text: "#e6edf7",
    textMuted: "#9aa6be",
    textSubtle: "#64708a",
    accent: "#5b8cff",
    accentText: "#0b0d12",
    success: "#3dd68c",
    warning: "#f5b851",
    error: "#f46868",
    info: "#61dafb",
    diffAdd: "#3dd68c",
    diffDel: "#f46868",
    backdrop: "#000000a0",
  },
  "tokyo-night": {
    id: "tokyo-night",
    name: "Tokyo Night",
    bg: "#1a1b26",
    bgPanel: "#16161e",
    bgElevated: "#24283b",
    bgSelected: "#2e3c64",
    border: "#3b4261",
    borderFocused: "#7aa2f7",
    text: "#c0caf5",
    textMuted: "#a9b1d6",
    textSubtle: "#565f89",
    accent: "#7aa2f7",
    accentText: "#1a1b26",
    success: "#9ece6a",
    warning: "#e0af68",
    error: "#f7768e",
    info: "#7dcfff",
    diffAdd: "#9ece6a",
    diffDel: "#f7768e",
    backdrop: "#000000a0",
  },
  catppuccin: {
    id: "catppuccin",
    name: "Catppuccin Mocha",
    bg: "#1e1e2e",
    bgPanel: "#181825",
    bgElevated: "#313244",
    bgSelected: "#45475a",
    border: "#45475a",
    borderFocused: "#cba6f7",
    text: "#cdd6f4",
    textMuted: "#a6adc8",
    textSubtle: "#6c7086",
    accent: "#cba6f7",
    accentText: "#1e1e2e",
    success: "#a6e3a1",
    warning: "#f9e2af",
    error: "#f38ba8",
    info: "#89dceb",
    diffAdd: "#a6e3a1",
    diffDel: "#f38ba8",
    backdrop: "#000000a0",
  },
  gruvbox: {
    id: "gruvbox",
    name: "Gruvbox Dark",
    bg: "#282828",
    bgPanel: "#1d2021",
    bgElevated: "#3c3836",
    bgSelected: "#504945",
    border: "#504945",
    borderFocused: "#fabd2f",
    text: "#ebdbb2",
    textMuted: "#d5c4a1",
    textSubtle: "#928374",
    accent: "#fabd2f",
    accentText: "#282828",
    success: "#b8bb26",
    warning: "#fe8019",
    error: "#fb4934",
    info: "#83a598",
    diffAdd: "#b8bb26",
    diffDel: "#fb4934",
    backdrop: "#000000a0",
  },
  solarized: {
    id: "solarized",
    name: "Solarized Dark",
    bg: "#002b36",
    bgPanel: "#073642",
    bgElevated: "#0d4352",
    bgSelected: "#155466",
    border: "#255e6e",
    borderFocused: "#268bd2",
    text: "#eee8d5",
    textMuted: "#93a1a1",
    textSubtle: "#657b83",
    accent: "#268bd2",
    accentText: "#fdf6e3",
    success: "#859900",
    warning: "#b58900",
    error: "#dc322f",
    info: "#2aa198",
    diffAdd: "#859900",
    diffDel: "#dc322f",
    backdrop: "#000000a0",
  },
};

export const THEME_IDS = Object.keys(TUI_THEMES);

export function resolveTheme(id?: string): TuiTheme {
  if (id && TUI_THEMES[id]) {
    return TUI_THEMES[id]!;
  }
  return TUI_THEMES["t3-dark"]!;
}
