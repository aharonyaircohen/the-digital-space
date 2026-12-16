# Current hosted staging route exclusions

These inventory exclusions follow the route gates at develop
`01a6d5f83f2a677306077313500663927ad13110`. They change no application behavior,
publication state or access gate. No application bug was demonstrated.

| Route | Reason and source |
| --- | --- |
| `/courses/dmama-haya` | Public synthetic fixture for local development only. Its page checks `localPreviewEnabled` and `learnerPublicPreviewEnabled`; `staging/environment.ts` requires explicit local development flags with no Render markers, and `_components/preview-config.ts` requires a loopback host. Hosted staging intentionally cannot render it. |
| `/learn/preview` | Page and layout call `_components/private-preview-access.ts:requirePrivatePreview` before session/data access. `_components/preview-config.ts:learnerPrivatePreviewEnabled` uses `staging/environment.ts:isTdspaceStaging`, pinned to the older `tdspace.onrender.com` demo service (`srv-dc3itaq9lscs73b26tl0`). Current authorized staging (`course-hub-private-preview.onrender.com`, `srv-dc3hk5gu01pc73emb7n0`) is outside this gate. Both auth states are excluded. |
| `/learn/preview/dmama-haya` | Page and layout use the same private-preview gate. Its alternate `?step=lesson` branch is excluded for the same reason. |

Component paths above are under `app/(learner)/`. History `f2890b3` introduced
the private preview for the older demo service/host explicitly. The prior
CHI9-GAPS read-only investigation found health 200 and all three routes 404;
step-1 also observed the signed-in overview 404. Phase A reused this evidence
without new staging requests.

The active inventory is 12 pages × 2 widths × 2 themes = 48 mandatory cells.
The historical pre-admin runtime inventory had 11 pages / 44 cells. Unexpected
404s on included pages still fail. The admin access outcome stays included;
the actual admin dashboard now has four mandatory authenticated cells (390/1280, light/dark). The historical captures remain references; pending dashboard inventory is explicit until the next staging baseline.
Historical step-1 manifest and all PNGs remain unchanged. Future live references
must be added in a distinct run directory alongside the historical files.
