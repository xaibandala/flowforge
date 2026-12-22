import { alpha, createTheme, type Theme as MuiTheme } from '@mui/material/styles';
import type { Theme } from './theme-provider';

const FONT = "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

/** Signature red, used for filled buttons and accents in both modes (white text: 6:1). */
const RED = '#e50914';

const PALETTES = {
  light: {
    primary: { main: RED, dark: '#b20710', light: '#f6121d', contrastText: '#ffffff' },
    background: { default: '#f3f3f3', paper: '#ffffff' },
    text: { primary: '#141414', secondary: '#5f5f5f' },
    divider: '#e2e2e2',
    // Red text on white is readable as is.
    accentText: RED,
  },
  dark: {
    primary: { main: RED, dark: '#b20710', light: '#ff4d57', contrastText: '#ffffff' },
    background: { default: '#141414', paper: '#1c1c1c' },
    text: { primary: '#ffffff', secondary: '#b3b3b3' },
    divider: '#2f2f2f',
    // Pure red text on near-black is only 3:1, so links and text buttons use a lighter red.
    accentText: '#ff4d57',
  },
} as const;

/**
 * The app's MUI theme for one colour mode: near-black (dark) or off-white (light) surfaces with
 * a bold red accent. The mode itself comes from ThemeProvider (the `dark` class on <html>, set
 * before first paint), so the toggle and saved choice keep working.
 */
export function createAppTheme(mode: Theme): MuiTheme {
  const { accentText, ...palette } = PALETTES[mode];
  const dark = mode === 'dark';
  return createTheme({
    palette: {
      mode,
      ...palette,
      secondary: { main: dark ? '#e5e5e5' : '#333333' },
      success: { main: dark ? '#46d369' : '#1e8e3e' },
      warning: { main: dark ? '#f5c518' : '#b26a00' },
      error: { main: dark ? '#ff6b6b' : '#c62828' },
      info: { main: dark ? '#54b9ff' : '#0b6bcb' },
      action: { hover: alpha(dark ? '#ffffff' : '#000000', dark ? 0.06 : 0.04) },
    },
    // Same widths as the Tailwind breakpoints the layouts were designed with (MUI's own
    // defaults are wider: xl would be 1536px, which kept the editor and dashboard stacked).
    breakpoints: { values: { xs: 0, sm: 640, md: 768, lg: 1024, xl: 1280 } },
    shape: { borderRadius: 4 },
    typography: {
      fontFamily: FONT,
      h1: { fontSize: '1.75rem', fontWeight: 800, letterSpacing: '-0.02em' },
      h2: { fontSize: '1.125rem', fontWeight: 700 },
      h3: { fontSize: '1rem', fontWeight: 700 },
      h4: { fontSize: '0.9375rem', fontWeight: 700 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: { body: { WebkitFontSmoothing: 'antialiased' } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { borderRadius: 4 } },
        variants: [
          {
            props: { variant: 'contained', color: 'primary' },
            style: { '&:hover': { backgroundColor: palette.primary.light } },
          },
          {
            props: { variant: 'outlined', color: 'primary' },
            style: { color: accentText, borderColor: alpha(accentText, 0.5) },
          },
          { props: { variant: 'text', color: 'primary' }, style: { color: accentText } },
        ],
      },
      MuiLink: { styleOverrides: { root: { color: accentText } } },
      MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
      MuiSelect: { defaultProps: { size: 'small' } },
      MuiFormControl: { defaultProps: { size: 'small' } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            backgroundColor: dark ? '#262626' : '#ffffff',
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: accentText },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: { root: { '&.Mui-focused': { color: palette.text.secondary } } },
      },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        styleOverrides: { root: { borderRadius: 6 } },
      },
      MuiPaper: {
        styleOverrides: {
          root: { backgroundImage: 'none' },
          outlined: { borderColor: palette.divider },
        },
      },
      MuiChip: { defaultProps: { size: 'small' }, styleOverrides: { root: { fontWeight: 600 } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 6 } } },
      MuiTableCell: {
        styleOverrides: {
          head: {
            fontSize: '0.75rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            color: palette.text.secondary,
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 4,
            '&.active': {
              backgroundColor: alpha(RED, dark ? 0.16 : 0.08),
              color: palette.text.primary,
              fontWeight: 700,
              boxShadow: `inset 3px 0 0 ${RED}`,
              '& .MuiListItemIcon-root': { color: accentText },
            },
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            '&.Mui-selected': {
              backgroundColor: alpha(RED, dark ? 0.2 : 0.1),
              color: palette.text.primary,
            },
          },
        },
      },
      MuiTooltip: { defaultProps: { arrow: true } },
    },
  });
}
