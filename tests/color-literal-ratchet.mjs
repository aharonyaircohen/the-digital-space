// Inspect declaration values, never selectors such as #abc or #details.
export function literalColorDeclarations(css) {
  const counts = {}
  const rawColor = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])|\b(?:rgba?|hsla?)\s*\(/i
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const declaration of body.split(';')) {
      if (!rawColor.test(declaration)) continue
      const key = `${selector.trim().replace(/\s+/g, ' ')} { ${declaration.trim()} }`
      counts[key] = (counts[key] ?? 0) + 1
    }
  }
  return counts
}

export function unexpectedColorDeclarations(css, allowlist) {
  return Object.entries(literalColorDeclarations(css))
    .filter(([declaration, count]) => count > (allowlist[declaration] ?? 0))
    .map(([declaration]) => declaration)
}
