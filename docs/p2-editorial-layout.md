# Editorial and reading layout

The public catalog uses intrinsic card heights with a 40px finish before the footer. Its standalone card titles are h2; embedded catalog cards remain h3 beneath a section h2.

Article previews without an uploaded hero (including the homepage feed) use the existing sea, mountain and forest brand photography by topic. The original hero and scientific figures remain in the article, uncropped and in full color. Topic previews share an 8:5 ratio, 16px inner radius and muted photographic treatment; article hero frames use 16:9 with containment and the 24px site radius. No imported source bytes or article text are changed.

Imported heading ranks are rebased below the page h1 and jumps are clamped to one level. Editorial typography uses the shared learner scale. Reading paragraphs and lists explicitly align to the start of the RTL document even when imported rich text carries centered inline formatting.

Breadcrumbs remain one scrollable RTL row. Long items truncate visually with the full label in the accessible text and title. Focus scrolls a link into view; separators remain on the same row.

Regression: `NODE_PATH=<playwright install>/node_modules node --test ops/qa/p2-editorial.browser.test.cjs ops/qa/article-tables.browser.test.cjs`. This serves actual components and production CSS on loopback with remote requests blocked, covering 320/390/1280 in both themes and all 29 article outlines. The VPS QA entrypoint is `/srv/ops/qa/kod-vq4-editorial.cjs`. Header behavior is covered by the existing `shared-header.browser.test.cjs`. Full staging verification and independent review run separately.

ArticleCards prefers the populated uploaded hero, projected through `articleCardData` with only its URL and positive intrinsic dimensions. Uploaded previews retain their natural aspect ratio and full color; missing, unpopulated, or non-image media use the existing topic fallback. The listing and related cards share this projection.

Sanitized rectangular four-column tables with one unambiguous column-header row wrap into the reading column on desktop. At 600px and below, each row stacks into full-width cells with labels derived from its original column headers. The original table text, RTL direction, column headers and explicit table roles remain available; complex/spanning or multi-level header tables keep the keyboard-scrollable fallback. No CMS article bytes change.

Regression: `node --test tests/article-card-hero.test.mjs tests/article-tables.test.mjs` and `NODE_PATH=<playwright install>/node_modules node --test ops/qa/article-hero-responsive.browser.test.cjs ops/qa/article-tables.browser.test.cjs`. The responsive browser case checks 390/1280 in light/dark, full 11-row/four-column content, labels and RTL, image sizing/fallback, and container/document overflow. `ARTICLE_HERO_SHOTS` optionally saves screenshots. The installed `/srv/ops/qa/kod-art5008c.cjs` entry runs the versioned browser case against an explicitly supplied checkout, without deployment or network writes.
