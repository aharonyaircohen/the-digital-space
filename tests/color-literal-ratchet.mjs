import { compile } from 'stylis'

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

// CSS Syntax escapes: 1–6 hex digits plus optional whitespace, or one escaped character.
// Invalid Unicode scalars become the replacement character, as in CSS tokenization.
function decodeCssEscapes(value) {
  return value.replace(/\\([\da-f]{1,6})(?:\r\n|[ \t\r\n\f])?|\\([^\r\n\f])/gi, (_, hex, character) => {
    if (!hex) return character
    const code = Number.parseInt(hex, 16)
    return String.fromCodePoint(!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code)
  })
}

// Shared by stylesheet declarations and TS/TSX string values. SVG paint-server URLs
// identify resources rather than colors (including IDs that happen to look like hex).
export function hasRawColorValue(value) {
  const decoded = decodeCssEscapes(value)
  return rawColor.test(decoded.replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)/gi, ''))
}

// Inspect declaration values, never selectors such as #abc or #details.
export function literalColorDeclarations(css) {
  const counts = {}
  // Stylis is the app's existing CSS parser; traversal includes declarations beside nested rules.
  function visit(nodes, context = []) {
    for (const node of nodes) {
      if (node.type === 'decl') {
        if (!hasRawColorValue(node.children)) continue
        const declaration = node.value.replace(/;$/, '')
        const key = `${context.join(' ').trim().replace(/\s+/g, ' ')} { ${declaration} }`
        counts[key] = (counts[key] ?? 0) + 1
      } else if (Array.isArray(node.children)) {
        // Resolved selector props handle &:hover; conditional context prevents allowance reuse.
        const selector = node.type === 'rule' ? node.props.join(',') : node.value
        visit(node.children, [...context, selector])
      }
    }
  }
  visit(compile(css))
  return counts
}

export function unexpectedColorDeclarations(css, allowlist) {
  return Object.entries(literalColorDeclarations(css))
    .filter(([declaration, count]) => count > (allowlist[declaration] ?? 0))
    .map(([declaration]) => declaration)
}
