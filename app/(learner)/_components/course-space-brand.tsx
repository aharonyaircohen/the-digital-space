import type {CourseBrand} from '../../../staging/course-brand-preset'

const paints = {
  neutral: { base: '#31534b', ink: '#def3e8' },
  'deep-green-mint': { base: '#15453b', ink: '#bfeeda' },
  'muted-indigo': { base: '#333c70', ink: '#e0e6ff' },
} as const

/** Decorative fixed local artwork; never interpolates course-provided URLs or styles. */
export function CourseSpaceMark({brand}: {brand: CourseBrand}) {
  const paint = paints[brand.palette]
  return <svg aria-hidden="true" focusable="false" width="32" height="32"
    viewBox="0 0 32 32" data-course-mark={brand.mark} style={{flexShrink: 0}}>
    <circle cx="16" cy="16" r="16" fill={paint.base} />
    {brand.mark === 'linework'
      ? <path d="M9 21l7-12 7 12M13 17h6" fill="none" stroke={paint.ink} strokeWidth="1.5" />
      : <g fill="none" stroke={paint.ink}>
          <ellipse cx="16" cy="16" rx="10" ry="5" />
          <ellipse cx="16" cy="16" rx="5" ry="2.5" />
        </g>}
  </svg>
}

export function CourseSpaceCover({brand}: {brand: CourseBrand}) {
  if (brand.cover === 'none') return null
  const paint = paints[brand.palette]
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 640 200" data-course-cover={brand.cover}
    style={{display:'block', width:'100%', height:'auto', maxHeight:240, marginBlockEnd:24}}>
    <rect width="640" height="200" rx="18" fill={paint.base} />
    {brand.cover === 'horizon-ripple'
      ? <g fill="none" stroke={paint.ink} strokeWidth="2">
          <path d="M0 87h640" /><ellipse cx="320" cy="128" rx="140" ry="24" />
          <ellipse cx="320" cy="128" rx="72" ry="13" />
        </g>
      : <path d="M235 151l85-105 85 105zM273 109h94M288 151l32-40 32 40" fill="none" stroke={paint.ink} strokeWidth="2" />}
  </svg>
}
