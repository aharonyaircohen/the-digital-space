// Decorative technical silhouettes follow component identity, never list position.
const componentIcons = {
  'מיכל אגירה': 'vessel',
  'ורטקס מגנטי': 'stirrer',
  'צינור חיבור': 'tubing',
  'מכשיר מימן': 'generator',
  'מפזר מימן': 'diffuser',
  'אטם סיליקון': 'gasket',
  'תחנת טעינה': 'charging',
} as const

export type ComponentIcon = typeof componentIcons[keyof typeof componentIcons] | 'generic'

export function componentIcon(name: string): ComponentIcon {
  return Object.hasOwn(componentIcons, name) ? componentIcons[name as keyof typeof componentIcons] : 'generic'
}

const paths: Record<ComponentIcon, string> = {
  vessel: 'M14 9h20v7l5 8v14a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3V24l5-8V9Z M18 5h12 M14 16h20 M10 28h28 M29 34h12v5 M17 41v3 M31 41v3',
  stirrer: 'M8 30h32l3 11H5l3-11Z M12 35h9 M33 35h3 M24 26c-9 0-13-5-10-10 3-6 15-6 18-1 3 5-6 9-11 5-4-3 0-7 5-5 M24 5v4 M7 18h4 M37 18h4',
  tubing: 'M7 9h20a10 10 0 0 1 0 20H19a3 3 0 0 0 0 6h22 M7 15h20a4 4 0 0 1 0 8H19a9 9 0 0 0 0 18h22 M7 7v10 M41 33v10',
  generator: 'M16 7h16v6H16z M14 13h20v28H14z M19 19h10v8H19z M20 34h8 M24 16v3 M24 27v3 M7 18v12 M41 18v12 M5 24h4 M39 24h4',
  diffuser: 'M24 7v15 M20 7h8 M17 22h14v18H17z M17 27h14 M21 31h1 M26 31h1 M21 35h1 M26 35h1 M9 17h1 M36 13h1 M12 8h1 M35 24h1',
  gasket: 'M41 24a17 17 0 1 1-34 0 17 17 0 0 1 34 0Z M33 24a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M12 12l6 6 M30 30l6 6',
  charging: 'M8 29h32v12H8z M14 35h2 M21 35h2 M28 35h2 M35 35h1 M19 6v8 M29 6v8 M16 14h16v5a8 8 0 0 1-16 0v-5Z M24 27v2',
  generic: 'M10 10h28v28H10z M17 17h14v14H17z M18 5v5 M30 5v5 M18 38v5 M30 38v5 M5 18h5 M5 30h5 M38 18h5 M38 30h5',
}

export function TechnicalIcon({icon = 'generic'}: {icon?: ComponentIcon}) {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false" data-component-icon={icon}>
    <path d={paths[icon]} />
  </svg>
}
