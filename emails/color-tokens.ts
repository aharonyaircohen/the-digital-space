/** Email clients require numeric inline colors, not custom properties.
 * app/tokens.css owns the corresponding --email-* semantic roles. Independent
 * base and CSS parity tests guard this deliberately small compatibility adapter.
 */
type EmailColorRole = 'link' | 'button' | 'onButton' | 'background' | 'surface' | 'text' | 'divider' | 'muted'
export const emailColors = {
  link: '#5b4bb7',
  button: '#5b4bb7',
  onButton: '#ffffff',
  background: '#f6f4fb',
  surface: '#ffffff',
  text: '#222',
  divider: '#e5e1f0',
  muted: '#777',
} as const satisfies Record<EmailColorRole, `#${string}`>
