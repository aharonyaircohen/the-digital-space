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
    '& hr': {border: 0, borderTop: '1px solid var(--line-paper-ui)'},
    '& blockquote': {
      color: 'var(--ink-muted)', borderInlineStart: '3px solid var(--line-paper-ui)',
      marginInline: 0, paddingInlineStart: 'var(--s-4)',
    },
  },
} as const
