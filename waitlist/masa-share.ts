/** Verbatim digital-reality-source/business/breathing-share-button-copy.md, tasks#143. */
export const masaShare = {
  prompt: 'יש מישהו קרוב שזה יכול להתאים לו?',
  label: 'שלחו לחבר בוואטסאפ',
  message: 'נרשמתי ל"מסע בנשימה": שבעה ערבים רצופים של עבודת נשימה עמוקה ועוצמתית בשידור חי. חשבתי שזה יכול להתאים גם לך. פרטים והרשמה:\nhttps://gameofcreation.tech/courses/masa-banishima',
} as const
export const masaShareHref = 'https://wa.me/?text=' + encodeURIComponent(masaShare.message)
