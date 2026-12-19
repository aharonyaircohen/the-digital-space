/** Email clients require numeric inline colors, not custom properties.
 * app/tokens.css owns the corresponding --email-* semantic roles. Independent
 * base and CSS parity tests guard this deliberately small compatibility adapter.
 */
type EmailColorRole = 'link' | 'button' | 'onButton' | 'background' | 'surface' | 'text' | 'divider' | 'muted'
export const emailColors = {
  link: '#4b44b8',
  button: '#4b44b8',
  onButton: '#f6f4fa',
  background: '#f3f0f7',
  surface: '#fdfcff',
  text: '#181538',
  divider: '#ddd6eb',
  muted: '#544d75',
} as const satisfies Record<EmailColorRole, `#${string}`>
