import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return {
    rules: [{ userAgent: "*", allow: ["/", "/privacy"], disallow: ["/api/", "/dashboard", "/leads", "/contacts", "/inbox", "/appointments", "/calendar", "/services", "/knowledge-base", "/ai-agent", "/automations", "/follow-ups", "/handover", "/analytics", "/settings", "/demo", "/demo-site", "/widget/", "/onboarding", "/login", "/register", "/dev/"] }],
    sitemap: `${base}/sitemap.xml`,
  };
}
