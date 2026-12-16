Every HTML document exposes `<meta name="build-sha" content="<full commit ID>">`;
every path receives `X-Build-Sha` through Next's universal response headers.
`next.config.mjs` resolves one validated 40-character commit ID from
`RENDER_GIT_COMMIT`, falling back to `git rev-parse HEAD` when building locally.
The same value is embedded in the build environment for public, learner, admin,
404, error documents, and the standalone unsubscribe HTML page. Only the commit ID is made public. Building without
either a valid Render ID or git metadata fails rather than advertising an unknown
or partial identity. Rebuild to change this value; runtime environment changes do
not replace the compiled page marker or generated header manifest.

Article tables retain native table semantics and all original text. The renderer
adds a focusable region labelled by the existing article heading around each
sanitized table. Shared brand surfaces, borders, and focus styling apply in both
themes. Wide tables scroll inside that region; the rest of the reading column
stays stationary. No new UI copy is introduced.
