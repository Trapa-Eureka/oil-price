/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    // fuel slugs were renamed to include the "gasoline" keyword; the old
    // URLs were briefly live (and in the sitemap), so redirect permanently
    return ["91", "95", "97"].map((n) => ({
      source: `/ron${n}-price/:area`,
      destination: `/gasoline-ron${n}-price/:area`,
      permanent: true,
    }));
  },
};
export default nextConfig;
