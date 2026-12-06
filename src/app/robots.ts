import type { MetadataRoute } from "next";

// Keep crawlers off the API routes (analyze calls the AI model); pages stay crawlable.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" } };
}
