// Replaced by Next at build time; identical in server and client error documents.
export function BuildShaMeta() {
  return <meta name="build-sha" content={process.env.NEXT_PUBLIC_BUILD_SHA} />
}
