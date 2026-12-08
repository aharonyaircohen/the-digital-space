// CSS named colors are fixed data, kept local to avoid a new test dependency.
const namedColors = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon
darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray
dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green
greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy
oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip
peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/)
// transparent/currentColor and CSS-wide keywords stay contextual; var(--red) is a token reference.
// Modern functions define raw colors even when their channels are supplied through variables.
const rawColor = new RegExp(
  '#(?:[\\da-f]{8}|[\\da-f]{6}|[\\da-f]{4}|[\\da-f]{3})(?![\\w-])' +
  '|(?<![\\w-])(?:' + namedColors.join('|') + ')(?![\\w-])' +
  '|(?<![\\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|device-cmyk)\\s*\\(', 'i',
)

// Inspect declaration values, never selectors such as #abc or #details.
export function literalColorDeclarations(css) {
  const counts = {}
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const declaration of body.split(';')) {
      if (!rawColor.test(declaration.slice(declaration.indexOf(':') + 1))) continue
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
