/** @type {import('next').NextConfig} */
// Server-side proxy: the browser always calls /api/* on the same origin as the
// UI; Next.js (running in the pulse-ui pod) forwards to the backend via cluster
// DNS. Avoids baking a public URL into the static bundle and eliminates CORS.
// Set PULSE_API_INTERNAL_URL via the pod's configMap (or compose env) to point
// at the backend. Falls back to localhost:8000 for local `next dev` outside
// docker.
const API_INTERNAL = process.env.PULSE_API_INTERNAL_URL || "http://localhost:8000";

const nextConfig = {
  output: "standalone",
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${API_INTERNAL}/api/:path*` },
    ];
  },
};

export default nextConfig;
