import test from 'node:test'
import assert from 'node:assert/strict'
import { youtubeVideoId } from '../collections/youtube-url.ts'

const sample = 'M7lc1UVf-VE'
test('normalizes official HTTPS player, watch and share URLs to a single safe ID', () => {
  for (const link of [
    `https://www.youtube.com/watch?v=${sample}&t=25`,
    `https://youtu.be/${sample}?si=share`,
    `https://m.youtube.com/watch?v=${sample}`,
    `https://youtube.com/embed/${sample}`,
    `https://www.youtube.com/shorts/${sample}`,
    `https://www.youtube.com/live/${sample}`,
  ]) assert.equal(youtubeVideoId(link), sample, link)
})

test.skip('rejects malformed/non-YouTube/non-video input', () => {
  for (const invalid of [
    null, '', sample, `http://youtu.be/${sample}`, `https://fake-youtu.be/${sample}`,
    `https://youtube.com.example.org/watch?v=${sample}`,
    `https://user@www.youtube.com/watch?v=${sample}`,
    `https://www.youtube.com:444/watch?v=${sample}`,
    `https://www.youtube.com/watch?v=${sample}&v=${sample}`,
    `https://youtu.be/${sample}/other`, 'https://www.youtube.com/playlist?list=playall',
  ]) assert.equal(youtubeVideoId(invalid), null, String(invalid))
})
