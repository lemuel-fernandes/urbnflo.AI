/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Docker image runs `next start` with production node_modules. Emitting
  // `.next/standalone` is deliberately off: Next 16 + pnpm produced an
  // incomplete traced tree (missing @next/env and @swc/helpers), which crashed
  // the server on boot.
  images: {
    unoptimized: true,
  },
}

export default nextConfig
