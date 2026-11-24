// app/globals.css is the source of truth; theme.test.ts checks this adapter.
export const theme = {
  colors: {
    ground: '#f4f5f3', surface: '#ffffff', ink: '#18212b', muted: '#5b6470',
    line: '#e3e6e1', brand: '#1f4e5a', 'brand-tint': '#e2ecee', no: '#b4382f', 'no-text': '#a8352c',
  },
  controlRadius: 12,
} as const;
