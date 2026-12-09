// A district's web address: crsd.antiblocked.com. Shared by the website and the server.

export const ROOT_DOMAIN = "antiblocked.com";

// Subdomains AntiBlocked uses itself, or that would look official to a visitor.
export const RESERVED_SLUGS = [
  "www", "api", "app", "admin", "blocked", "dashboard", "login", "signin", "signup", "auth",
  "billing", "invite", "mail", "email", "static", "assets", "cdn", "support", "help", "status",
  "docs", "blog", "dev", "staging", "test", "demo", "preview", "district", "school", "teacher",
  "student", "antiblocked", "security", "account", "accounts"
];

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

export function normalizeSlug(value) {
  return String(value || "").trim().toLowerCase()
    .replace(/\.antiblocked\.com$/, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

// Returns a problem to show the person, or "" when the address is usable.
export function slugProblem(slug) {
  if (!slug) return "Choose a web address for your district.";
  if (slug.length < 3) return "Use at least 3 letters or numbers.";
  if (!SLUG_PATTERN.test(slug)) return "Use letters, numbers and dashes, starting and ending with a letter or number.";
  if (RESERVED_SLUGS.includes(slug)) return `${slug}.${ROOT_DOMAIN} is reserved. Try another.`;
  return "";
}

// "Council Rock School District" → "crsd"; "Lincoln High" → "lincoln-high".
export function suggestSlug(name) {
  const words = String(name || "").toLowerCase().replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
  const significant = words.filter((w) => !["of", "the", "and", "for", "at"].includes(w));
  if (significant.length >= 3) {
    const initials = significant.map((w) => w[0]).join("");
    if (initials.length >= 3) return initials.slice(0, 30);
  }
  return normalizeSlug(significant.join("-"));
}

// The district subdomain this page was opened on, or "" on the main site.
// ?district=crsd does the same, for previews and local testing.
export function slugFromLocation(location = globalThis.location) {
  const param = new URLSearchParams(location?.search || "").get("district");
  if (param) return normalizeSlug(param);
  const host = String(location?.hostname || "").toLowerCase();
  if (!host.endsWith(`.${ROOT_DOMAIN}`)) return "";
  const sub = host.slice(0, -(ROOT_DOMAIN.length + 1));
  if (!sub || sub.includes(".") || RESERVED_SLUGS.includes(sub)) return "";
  return sub;
}

export function districtUrl(slug) {
  return `https://${slug}.${ROOT_DOMAIN}`;
}
