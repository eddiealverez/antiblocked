// Sign-in on the main site: find your district and go to its own sign-in page
// (crsd.antiblocked.com). A district page remembers it in a cookie shared by
// every antiblocked.com address, so next time Sign in takes you straight there,
// and that page signs you in by itself.
import { ref, get } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { ROOT_DOMAIN, normalizeSlug, districtUrl } from "./district-address.js";

const COOKIE = "ab_district";
const YEAR = 60 * 60 * 24 * 365;

const onRealDomain = () => location.hostname === ROOT_DOMAIN || location.hostname.endsWith(`.${ROOT_DOMAIN}`);

// Where a district's sign-in page lives. Off antiblocked.com (previews, local
// testing) the same page with ?district= stands in for the subdomain.
export function districtHref(slug) {
  if (onRealDomain()) return districtUrl(slug);
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("district", slug);
  return url.toString();
}

export function rememberedDistrict() {
  const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`));
  if (match) return normalizeSlug(decodeURIComponent(match[1]));
  try { return normalizeSlug(localStorage.getItem(COOKIE) || ""); } catch { return ""; }
}

export function rememberDistrict(slug) {
  const value = normalizeSlug(slug);
  if (!value) return;
  const domain = onRealDomain() ? `; Domain=${ROOT_DOMAIN}` : "";
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${encodeURIComponent(value)}; Max-Age=${YEAR}; Path=/; SameSite=Lax${domain}${secure}`;
  try { localStorage.setItem(COOKIE, value); } catch { /* private mode */ }
}

export function forgetDistrict() {
  const domain = onRealDomain() ? `; Domain=${ROOT_DOMAIN}` : "";
  document.cookie = `${COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${domain}`;
  try { localStorage.removeItem(COOKIE); } catch { /* private mode */ }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// The district's logo when it has one, else its initials.
function markHtml(d) {
  if (typeof d.icon === "string" && d.icon.startsWith("data:image/")) return `<span class="lp-finder-mark has-logo"><img src="${esc(d.icon)}" alt=""></span>`;
  return `<span class="lp-finder-mark">${esc(initials(d.name))}</span>`;
}

function initials(name) {
  const words = String(name || "").split(/\s+/).filter((w) => w && !/^(of|the|and|for)$/i.test(w));
  return words.slice(0, 3).map((w) => w[0].toUpperCase()).join("") || "?";
}

export function initDistrictFinder({ db, openButton }) {
  const modal = document.getElementById("district-finder");
  const input = document.getElementById("finder-input");
  const results = document.getElementById("finder-results");
  const empty = document.getElementById("finder-empty");
  const searchPane = document.getElementById("finder-search");
  const goingPane = document.getElementById("finder-going");
  const emailSlot = document.getElementById("finder-email-slot");
  const card = document.getElementById("auth-login-card");
  if (!modal || !input) return;

  let directory = null;
  let loading = null;
  let goTimer = null;
  let matches = [];
  let active = 0;

  async function loadDirectory() {
    if (directory) return directory;
    loading ||= get(ref(db, "districtDirectory"))
      .then((snap) => {
        directory = Object.entries(snap.val() || {})
          .map(([slug, d]) => ({ slug, name: String(d?.name || slug), icon: d?.icon || "" }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return directory;
      })
      .catch(() => { directory = []; return directory; });
    return loading;
  }

  function open() {
    clearTimeout(goTimer);
    modal.classList.remove("hidden", "show-email");
    document.body.classList.add("lp-modal-open");
    const slug = rememberedDistrict();
    if (slug) return showGoing(slug);
    showSearch();
  }

  function close() {
    clearTimeout(goTimer);
    modal.classList.add("hidden");
    document.body.classList.remove("lp-modal-open");
  }

  function showSearch() {
    clearTimeout(goTimer);
    goingPane.classList.add("hidden");
    searchPane.classList.remove("hidden");
    input.value = "";
    render();
    loadDirectory().then(render);
    setTimeout(() => input.focus(), 30);
  }

  // Remembered: go straight to the district, with a moment to pick another one.
  async function showGoing(slug) {
    searchPane.classList.add("hidden");
    goingPane.classList.remove("hidden");
    const host = onRealDomain() ? `${slug}.${ROOT_DOMAIN}` : `${slug} (test address)`;
    document.getElementById("finder-going-host").textContent = host;
    document.getElementById("finder-going-name").textContent = "Your district";
    document.getElementById("finder-going-mark").textContent = slug.slice(0, 3).toUpperCase();
    goTimer = setTimeout(() => { location.href = districtHref(slug); }, 1200);
    try {
      const snap = await get(ref(db, `districtSlugs/${slug}`));
      const name = snap.val()?.name;
      if (!snap.exists()) {
        // The address is gone (the district moved it): search instead.
        forgetDistrict();
        return showSearch();
      }
      if (name) {
        const mark = document.getElementById("finder-going-mark");
        document.getElementById("finder-going-name").textContent = name;
        const logo = snap.val()?.logo;
        if (typeof logo === "string" && logo.startsWith("data:image/")) {
          const img = document.createElement("img");
          img.src = logo;
          img.alt = "";
          mark.replaceChildren(img);
          mark.classList.add("has-logo");
        } else {
          mark.textContent = initials(name);
          if (/^#[0-9a-f]{6}$/i.test(snap.val()?.color || "")) mark.style.background = snap.val().color;
        }
      }
    } catch {
      // Keep going; the district page explains if something is wrong.
    }
  }

  async function render() {
    const q = input.value.trim().toLowerCase();
    const list = directory || [];
    if (!q) {
      matches = [];
      results.innerHTML = "";
      empty.textContent = directory ? "Start typing your district's name or web address." : "Loading districts…";
      empty.classList.remove("hidden");
      return;
    }
    const words = q.split(/\s+/).filter(Boolean);
    matches = list
      .map((d) => {
        const name = d.name.toLowerCase();
        const score = d.slug === normalizeSlug(q) ? 0 : name.startsWith(q) || d.slug.startsWith(q) ? 1 : words.every((w) => name.includes(w) || d.slug.includes(w)) ? 2 : -1;
        return { ...d, score };
      })
      .filter((d) => d.score >= 0)
      .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
      .slice(0, 8);
    // An address typed in full that isn't listed yet.
    const typed = normalizeSlug(q);
    if (!matches.length && typed.length >= 3 && /^[a-z0-9-]+$/.test(q.replace(/\.antiblocked\.com$/, ""))) {
      try {
        const snap = await get(ref(db, `districtSlugs/${typed}`));
        if (snap.exists() && input.value.trim().toLowerCase() === q) matches = [{ slug: typed, name: snap.val()?.name || typed, score: 0 }];
      } catch { /* not found */ }
    }
    active = 0;
    results.innerHTML = matches.map((d, i) => `
      <li role="option" aria-selected="${i === active}">
        <a href="${esc(districtHref(d.slug))}" data-slug="${esc(d.slug)}" class="${i === active ? "on" : ""}">
          ${markHtml(d)}
          <span><strong>${esc(d.name)}</strong><small>${esc(d.slug)}.${ROOT_DOMAIN}</small></span>
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
        </a>
      </li>`).join("");
    empty.classList.toggle("hidden", matches.length > 0);
    empty.innerHTML = 'No district found. Check the spelling, or ask your district admin for your sign-in address.';
  }

  function highlight(next) {
    if (!matches.length) return;
    active = (next + matches.length) % matches.length;
    results.querySelectorAll("a").forEach((a, i) => a.classList.toggle("on", i === active));
  }

  openButton?.addEventListener("click", open);
  modal.addEventListener("click", (event) => {
    if (event.target === modal || event.target.closest("[data-finder-close]")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) close();
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); highlight(active + 1); }
    if (event.key === "ArrowUp") { event.preventDefault(); highlight(active - 1); }
    if (event.key === "Enter" && matches[active]) location.href = districtHref(matches[active].slug);
  });
  document.getElementById("finder-other").addEventListener("click", showSearch);
  document.getElementById("finder-go-now").addEventListener("click", () => {
    clearTimeout(goTimer);
    location.href = districtHref(rememberedDistrict());
  });
  // Districts without an address yet, and AntiBlocked staff, sign in with email here.
  document.getElementById("finder-email-btn").addEventListener("click", () => {
    if (card && card.parentElement !== emailSlot) emailSlot.appendChild(card);
    modal.classList.add("show-email");
    document.getElementById("auth-email-input")?.focus();
  });
  document.getElementById("finder-back").addEventListener("click", () => {
    modal.classList.remove("show-email");
    showSearch();
  });

  return { open, close };
}
