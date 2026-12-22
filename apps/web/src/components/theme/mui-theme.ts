import { alpha, createTheme, type Theme as MuiTheme } from '@mui/material/styles';
import type { Theme } from './theme-provider';

const FONT = "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

const PALETTES = {
  light: {
    primary: { main: '#4f46e5', contrastText: '#ffffff' },
    background: { default: '#f8f9fb', paper: '#ffffff' },
    text: { primary: '#1f2330', secondary: '#667085' },
    divider: '#e6e8ee',
  },
  dark: {
    primary: { main: '#8b8cf8', contrastText: '#12131a' },
    background: { default: '#13151c', paper: '#1a1d26' },
    text: { primary: '#eef0f5', secondary: '#9aa1b2' },
    divider: '#2a2e3a',
  },
} as const;

/**
 * The app's MUI theme for one colour mode. The mode itself comes from ThemeProvider (the
 * `dark` class on <html>, set before first paint), so the toggle and saved choice keep working.
 */
export function createAppTheme(mode: Theme): MuiTheme {
  const palette = PALETTES[mode];
  return createTheme({
    palette: {
      mode,
      ...palette,
      success: { main: mode === 'dark' ? '#34d399' : '#059669' },
      warning: { main: mode === 'dark' ? '#fbbf24' : '#d97706' },
      error: { main: mode === 'dark' ? '#f87171' : '#dc2626' },
      info: { main: mode === 'dark' ? '#38bdf8' : '#0284c7' },
    },
    shape: { borderRadius: 8 },
    typography: {
      fontFamily: FONT,
      h1: { fontSize: '1.5rem', fontWeight: 600, letterSpacing: '-0.01em' },
      h2: { fontSize: '1.125rem', fontWeight: 600 },
      h3: { fontSize: '1rem', fontWeight: 600 },
      h4: { fontSize: '0.9375rem', fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 500 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: { body: { WebkitFontSmoothing: 'antialiased' } },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { borderRadius: 8 } },
      },
      MuiButtonBase: { defaultProps: { disableRipple: false } },
      MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
      MuiSelect: { defaultProps: { size: 'small' } },
      MuiFormControl: { defaultProps: { size: 'small' } },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        styleOverrides: { root: { borderRadius: 12 } },
      },
      MuiPaper: { styleOverrides: { outlined: { borderColor: palette.divider } } },
      MuiChip: { defaultProps: { size: 'small' }, styleOverrides: { root: { fontWeight: 500 } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 12 } } },
      MuiTableCell: {
        styleOverrides: {
          head: { fontSize: '0.75rem', fontWeight: 500, color: palette.text.secondary },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            '&.active': {
              backgroundColor: alpha(palette.primary.main, mode === 'dark' ? 0.18 : 0.1),
              color: palette.primary.main,
              '& .MuiListItemIcon-root': { color: palette.primary.main },
            },
          },
        },
      },
      MuiTooltip: { defaultProps: { arrow: true } },
    },
  });
}
