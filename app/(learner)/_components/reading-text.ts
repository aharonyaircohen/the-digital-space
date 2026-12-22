// Source rich text can carry inline alignment. Reading paragraphs and lists
// follow the document's RTL direction while images and media keep their layout.
export const readingTextStyles = {
  textAlign: 'start',
  '& p, & li': {textAlign: 'start !important', lineHeight: 'var(--lh-body)'},
} as const

// Shared lesson-body colors and semantic elements in document and video courses.
// This consumes the existing learner tokens; Payload Admin has its own theme.
export const lessonRichTextStyles = {
  '& .payload-richtext': {
    color: 'var(--ink)',
    '& h1, & h2, & h3, & h4, & h5, & h6, & p, & li, & strong, & em': {color: 'inherit'},
    '& a': {color: 'var(--link-accent)', textDecoration: 'underline'},
    '& [data-lesson-resources]': {
      listStyle: 'none', padding: 0, marginBlock: 'var(--s-5)', display: 'flex', flexDirection: 'column', gap: 'var(--s-3)',
      '& > li': {margin: 0, padding: 0, minWidth: 0},
      '& a': {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--s-4)',
        minWidth: 0, minHeight: 44, padding: 'var(--s-4)', border: '1px solid var(--line)',
        borderRadius: 'var(--r-md)', backgroundColor: 'var(--night-2)', color: 'var(--on-night)',
        fontFamily: 'var(--font-body)', fontSize: 'var(--fs-body)', lineHeight: 1.6,
        textDecoration: 'none', textAlign: 'start',
        '&:hover': {borderColor: 'var(--link-accent)'},
        '&:focus-visible': {outline: '3px solid var(--focus-on-shell)', outlineOffset: '3px'},
        '& svg': {flexShrink: 0, color: 'var(--link-accent)'},
      },
      '& [data-resource-copy]': {display: 'flex', flexDirection: 'column', minWidth: 0, gap: 'var(--s-1)'},
      '& [data-resource-title]': {fontWeight: 700, color: 'var(--on-night)'},
      '& [data-resource-domain]': {fontSize: 'var(--fs-small)', lineHeight: 1.6, color: 'var(--on-night-muted)', alignSelf: 'start'},
    },
    '& hr': {border: 0, borderTop: '1px solid var(--line-paper-ui)'},
    '& blockquote': {
      color: 'var(--ink-muted)', borderInlineStart: '3px solid var(--line-paper-ui)',
      marginInline: 0, paddingInlineStart: 'var(--s-4)',
    },
  },
} as const
