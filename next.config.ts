import type { NextConfig } from 'next'
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare'

const nextConfig: NextConfig = {
  serverExternalPackages: ['@prisma/client', '.prisma/client'],
  // node-postgres loads pg-cloudflare inside a Worker, but file tracing only copies that package's Node stub.
  outputFileTracingIncludes: { '/*': ['./node_modules/pg-cloudflare/**/*'] },
  poweredByHeader: false,
}
initOpenNextCloudflareForDev()
export default nextConfig
