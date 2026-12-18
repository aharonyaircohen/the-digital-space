# Article continuation

The article route appends continuation immediately after the reading body. It reuses ArticleCards and the article-topics category link style. A labelled navigation returns to the current category; an optional labelled section contains up to two related cards. All copy is inventoried outside the repository in the job folder and PR body.

The existing readArticles access boundary fetches at most three published articles from the category in publication/source order. Excluding the current id/sourceId leaves up to two cards without an unbounded query. Empty and singleton categories retain the return link without inventing related content.

Unit regression covers bounded access, exclusion, cap, order and empty/singleton results. Browser regression renders the actual article route with a read-only CMS fixture, checks after-body placement and empty continuation, keyboard focus and real navigation, RTL, no overflow at320/390/1280 in both themes and axe with zero serious/critical. Set UX3W_SHOTS for390/1280 screenshots. Live staging and raster review are separate from fixture proof. A dedicated workflow runs this regression and the capped production build.
