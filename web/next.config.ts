import { execFileSync } from 'node:child_process'
import { withPostHogConfig } from '@posthog/nextjs-config'
import type { NextConfig } from 'next'

// A non-empty key enables source-map processing.
const posthogPersonalApiKey = process.env.POSTHOG_PERSONAL_API_KEY

const allowedDevOrigins = process.env.ALLOWED_DEV_ORIGINS?.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

// Commit SHA of this build, surfaced to analytics (see instrumentation-client) so an
// error traces to the deployed code. Null if git is absent, never failing the build — and
// never a stand-in, which stale-chunk recovery would go on to compare as a real identity.
function resolveBuildId(): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD']).toString().trim()
  } catch {
    return null
  }
}

const buildId = resolveBuildId()

const nextConfig: NextConfig = {
  // Static export: assets served by Cloudflare's static layer, not a Function.
  // See docs/decisions.md. The PostHog rewrite moved to functions/x8m2k/[[path]].ts
  // (rewrites() aren't supported here); next/image needs unoptimized without a server.
  output: 'export',
  images: { unoptimized: true },

  ...(buildId ? { env: { NEXT_PUBLIC_BUILD_ID: buildId } } : {}),

  // `next dev` writes web/AGENTS.md and web/CLAUDE.md whenever it detects a coding agent.
  // The repo's own AGENTS.md already points agents at web/node_modules/next/dist/docs/.
  agentRules: false,
  // Upgrade reminders are written to the same file; Dependabot already covers upgrades.
  experimental: { agentUpgrade: false },

  turbopack: {
    root: process.cwd(),
  },

  ...(process.env.NODE_ENV === 'development' && allowedDevOrigins?.length
    ? { allowedDevOrigins }
    : {}),
}

// Uploads source maps so stack traces name real files, then deletes them before the export
// (finalize-source-maps.mts clears the rest). Must stay outermost: nested, it silently no-ops.
export default withPostHogConfig(nextConfig, {
  personalApiKey: posthogPersonalApiKey ?? '',
  projectId: process.env.POSTHOG_PROJECT_ID,
  // Used only by scripts/check-source-map-build.mts to target its local API.
  host: process.env.POSTHOG_BUILD_CHECK_HOST,
  sourcemaps: {
    enabled: Boolean(posthogPersonalApiKey),
    deleteAfterUpload: true,
  },
})
