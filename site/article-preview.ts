// Existing brand photography is used for editorial previews. Source figures stay
// inside the article, at full color and without cropping, where they are readable.
const sea = 'https://images.unsplash.com/photo-1505142468610-359e7d316be0?auto=format&fit=crop&w=1200&q=85'
const forest = 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1000&q=85'
const mountain = 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?auto=format&fit=crop&w=1800&q=85'
export function articlePreviewURL(topic: string) {
  return topic === 'מים' ? sea : topic === 'תודעה' ? mountain : forest
}
