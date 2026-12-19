/** Email clients require numeric inline colors, not custom properties.
 * app/tokens.css owns the corresponding --email-* semantic roles. Independent
 * base and CSS parity tests guard this deliberately small compatibility adapter.
 */
type EmailColorRole = 'link' | 'button' | 'onButton' | 'background' | 'surface' | 'text' | 'divider' | 'muted'
export const emailColors = {
  link: '#2a4d9c',
  button: '#2a4d9c',
  onButton: '#f4f3ef',
  background: '#f3f1ec',
  surface: '#faf9f5',
  text: '#161f3a',
  divider: '#d8d8e2',
  muted: '#4c5675',
} as const satisfies Record<EmailColorRole, `#${string}`>
