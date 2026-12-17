import type { ITheme } from '@xterm/xterm';

export type ThemeId = 'obsidian' | 'paper' | 'glass' | 'midnight';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  swatch: string;
  appBg: string;
  topbarBg: string;
  panelBg: string;
  modalBg: string;
  termBg: string;
  termHeaderBg: string;
  termHeaderFocusedBg: string;
  emptyCardBg: string;
  border: string;
  inputBg: string;
  subtleBtn: string;
  activeBtn: string;
  tabRailBg: string;
  workspaceTabActive: string;
  tabActive: string;
  tabIdle: string;
  mutedText: string;
  accentText: string;
  codeBg: string;
  xtermTheme: ITheme;
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian',
    subtitle: 'Default Dark',
    isDark: true,
    swatch: 'from-[#0B0C0E] to-[#1A1D24]',
    appBg: 'bg-[#0B0C0E] text-zinc-100',
    topbarBg: 'bg-[#111318] border-[#22252D]',
    panelBg: 'bg-[#13151A] border-[#22252D]',
    modalBg: 'bg-[#13151A] border-[#22252D]',
    termBg: 'bg-[#0E1014]',
    termHeaderBg: 'bg-[#151820] border-[#22252D]',
    termHeaderFocusedBg: 'bg-[#1B1F2A] border-[#282C38]',
    emptyCardBg:
      'bg-[#121419]/50 border-[#232730] hover:border-[#343946] hover:bg-[#161922]/85',
    border: 'border-[#22252D]',
    inputBg:
      'bg-[#0B0C0E] border-[#262A34] text-zinc-200 placeholder-zinc-500 focus:border-zinc-500/70',
    subtleBtn: 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]',
    activeBtn: 'text-zinc-100 bg-white/[0.11]',
    tabRailBg: 'bg-[#0B0C0E]/90 border-[#22252D]/90',
    workspaceTabActive: 'bg-[#1B1F29] text-zinc-100 border-white/[0.08] shadow-xs',
    tabActive: 'bg-[#1B1E26] text-zinc-100 border-[#2A2E39]',
    tabIdle: 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] border-transparent',
    mutedText: 'text-zinc-500',
    accentText: 'text-blue-400',
    codeBg: 'bg-[#0B0C0E]',
    xtermTheme: {
      background: '#0E1014',
      foreground: '#E4E4E7',
      cursor: '#60A5FA',
      cursorAccent: '#0E1014',
      selectionBackground: 'rgba(59, 130, 246, 0.30)',
      selectionForeground: '#FFFFFF',
      scrollbarSliderBackground: 'rgba(113, 113, 122, 0.35)',
      scrollbarSliderHoverBackground: 'rgba(113, 113, 122, 0.55)',
      scrollbarSliderActiveBackground: 'rgba(113, 113, 122, 0.70)',
      black: '#18181B',
      red: '#F87171',
      green: '#34D399',
      yellow: '#FBBF24',
      blue: '#60A5FA',
      magenta: '#C084FC',
      cyan: '#22D3EE',
      white: '#E4E4E7',
      brightBlack: '#52525B',
      brightRed: '#FCA5A5',
      brightGreen: '#6EE7B7',
      brightYellow: '#FDE68A',
      brightBlue: '#93C5FD',
      brightMagenta: '#D8B4FE',
      brightCyan: '#67E8F9',
      brightWhite: '#FAFAFA',
    },
  },
  paper: {
    id: 'paper',
    name: 'Paper',
    subtitle: 'Crisp Light',
    isDark: false,
    swatch: 'from-[#F6F7F9] to-[#FFFFFF]',
    appBg: 'bg-[#F6F7F9] text-zinc-900',
    topbarBg: 'bg-white border-zinc-200/90',
    panelBg: 'bg-white border-zinc-200/90',
    modalBg: 'bg-white border-zinc-200/90',
    termBg: 'bg-white shadow-xs',
    termHeaderBg: 'bg-[#F8F9FB] border-zinc-200/90',
    termHeaderFocusedBg: 'bg-[#ECEFF4] border-zinc-300/90',
    emptyCardBg: 'bg-white/60 border-zinc-200/90 hover:border-zinc-300 hover:bg-white',
    border: 'border-zinc-200/90',
    inputBg:
      'bg-[#F6F7F9] border-zinc-200 text-zinc-800 placeholder-zinc-400 focus:border-zinc-400',
    subtleBtn: 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100',
    activeBtn: 'text-zinc-900 bg-zinc-200/80',
    tabRailBg: 'bg-[#F1F3F6] border-zinc-200/80',
    workspaceTabActive: 'bg-white text-zinc-900 border-zinc-200/90 shadow-xs',
    tabActive: 'bg-[#F1F3F6] text-zinc-900 border-zinc-200',
    tabIdle: 'text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100/70 border-transparent',
    mutedText: 'text-zinc-400',
    accentText: 'text-blue-600',
    codeBg: 'bg-[#FAFAFC]',
    xtermTheme: {
      background: '#FFFFFF',
      foreground: '#18181B',
      cursor: '#2563EB',
      cursorAccent: '#FFFFFF',
      selectionBackground: 'rgba(37, 99, 235, 0.18)',
      selectionForeground: '#18181B',
      scrollbarSliderBackground: 'rgba(113, 113, 122, 0.28)',
      scrollbarSliderHoverBackground: 'rgba(113, 113, 122, 0.48)',
      scrollbarSliderActiveBackground: 'rgba(113, 113, 122, 0.62)',
      black: '#27272A',
      red: '#DC2626',
      green: '#059669',
      yellow: '#D97706',
      blue: '#2563EB',
      magenta: '#9333EA',
      cyan: '#0891B2',
      white: '#E4E4E7',
      brightBlack: '#71717A',
      brightRed: '#EF4444',
      brightGreen: '#10B981',
      brightYellow: '#F59E0B',
      brightBlue: '#3B82F6',
      brightMagenta: '#A855F7',
      brightCyan: '#06B6D4',
      brightWhite: '#18181B',
    },
  },
  glass: {
    id: 'glass',
    name: 'Liquid Glass',
    subtitle: 'Frosted Aurora',
    isDark: true,
    swatch: 'from-blue-600/60 via-sky-500/50 to-cyan-500/50',
    appBg: 'bg-[#080B14]/25 text-white',
    topbarBg: 'bg-white/[0.06] backdrop-blur-md border-white/[0.12] border-t-white/[0.20]',
    panelBg: 'bg-[#0B101D]/55 backdrop-blur-md border-white/[0.12]',
    modalBg: 'bg-[#0C1221]/92 border-white/[0.15]',
    termBg: 'bg-[#080B14]/45 backdrop-blur-md',
    termHeaderBg: 'bg-white/[0.06] border-white/[0.10] border-t-white/[0.18]',
    termHeaderFocusedBg: 'bg-white/[0.12] border-white/[0.16] border-t-white/[0.24]',
    emptyCardBg:
      'bg-white/[0.025] backdrop-blur-md border-white/[0.10] hover:border-white/[0.22] hover:bg-white/[0.055]',
    border: 'border-white/[0.12]',
    inputBg:
      'bg-black/30 border-white/[0.14] text-white placeholder-white/40 focus:border-white/35',
    subtleBtn: 'text-white/65 hover:text-white hover:bg-white/[0.10]',
    activeBtn: 'text-white bg-white/[0.18]',
    tabRailBg: 'bg-black/25 border-white/[0.10]',
    workspaceTabActive: 'bg-white/[0.14] text-white border-white/[0.16] shadow-xs',
    tabActive: 'bg-white/[0.14] text-white border-white/[0.18]',
    tabIdle: 'text-white/60 hover:text-white hover:bg-white/[0.07] border-transparent',
    mutedText: 'text-white/45',
    accentText: 'text-blue-400',
    codeBg: 'bg-black/30',
    xtermTheme: {
      background: 'rgba(0, 0, 0, 0)',
      foreground: '#F4F4F5',
      cursor: '#38BDF8',
      cursorAccent: '#0A0D16',
      selectionBackground: 'rgba(56, 189, 248, 0.28)',
      selectionForeground: '#FFFFFF',
      scrollbarSliderBackground: 'rgba(255, 255, 255, 0.22)',
      scrollbarSliderHoverBackground: 'rgba(255, 255, 255, 0.38)',
      scrollbarSliderActiveBackground: 'rgba(255, 255, 255, 0.52)',
      black: '#18181B',
      red: '#FB7185',
      green: '#34D399',
      yellow: '#FBBF24',
      blue: '#38BDF8',
      magenta: '#E879F9',
      cyan: '#22D3EE',
      white: '#F4F4F5',
      brightBlack: '#71717A',
      brightRed: '#FDA4AF',
      brightGreen: '#6EE7B7',
      brightYellow: '#FDE68A',
      brightBlue: '#7DD3FC',
      brightMagenta: '#F0ABFC',
      brightCyan: '#67E8F9',
      brightWhite: '#FFFFFF',
    },
  },
  midnight: {
    id: 'midnight',
    name: 'Midnight',
    subtitle: 'Tokyo Night',
    isDark: true,
    swatch: 'from-[#0F111A] to-[#1F243A]',
    appBg: 'bg-[#0F111A] text-[#C8D3F5]',
    topbarBg: 'bg-[#161925] border-[#252A3F]',
    panelBg: 'bg-[#161925] border-[#252A3F]',
    modalBg: 'bg-[#161925] border-[#252A3F]',
    termBg: 'bg-[#121520]',
    termHeaderBg: 'bg-[#1A1E2E] border-[#252A3F]',
    termHeaderFocusedBg: 'bg-[#222840] border-[#303756]',
    emptyCardBg:
      'bg-[#151824]/60 border-[#252A3F] hover:border-[#363E5C] hover:bg-[#1A1F2F]/90',
    border: 'border-[#252A3F]',
    inputBg:
      'bg-[#0F111A] border-[#2A304A] text-[#C8D3F5] placeholder-[#565F89] focus:border-[#4A5580]',
    subtleBtn: 'text-[#7A88CF] hover:text-[#C8D3F5] hover:bg-[#252A3F]/60',
    activeBtn: 'text-[#E2E8F0] bg-[#2A314C]',
    tabRailBg: 'bg-[#0F111A]/90 border-[#252A3F]/90',
    workspaceTabActive: 'bg-[#222840] text-[#C8D3F5] border-[#333B5C] shadow-xs',
    tabActive: 'bg-[#22273B] text-[#C8D3F5] border-[#323956]',
    tabIdle: 'text-[#7A88CF] hover:text-[#C8D3F5] hover:bg-[#1F2437] border-transparent',
    mutedText: 'text-[#565F89]',
    accentText: 'text-blue-400',
    codeBg: 'bg-[#0F111A]',
    xtermTheme: {
      background: '#121520',
      foreground: '#C8D3F5',
      cursor: '#82AAFF',
      cursorAccent: '#121520',
      selectionBackground: 'rgba(56, 189, 248, 0.25)',
      selectionForeground: '#E2E8F0',
      scrollbarSliderBackground: 'rgba(122, 136, 207, 0.32)',
      scrollbarSliderHoverBackground: 'rgba(122, 136, 207, 0.52)',
      scrollbarSliderActiveBackground: 'rgba(122, 136, 207, 0.68)',
      black: '#1A1E2E',
      red: '#FF757F',
      green: '#C3E88D',
      yellow: '#FFC777',
      blue: '#82AAFF',
      magenta: '#C099FF',
      cyan: '#86E1FC',
      white: '#C8D3F5',
      brightBlack: '#565F89',
      brightRed: '#FF98A4',
      brightGreen: '#D2F2A8',
      brightYellow: '#FFD99E',
      brightBlue: '#A3C1FF',
      brightMagenta: '#D4B8FF',
      brightCyan: '#A8EBFF',
      brightWhite: '#FFFFFF',
    },
  },
};

export const THEME_LIST: ThemeDefinition[] = [
  THEMES.obsidian,
  THEMES.paper,
  THEMES.glass,
  THEMES.midnight,
];
