// AntiBlocked's own emoji set: flat, rounded, in the brand palette, so they look
// the same on Chromebook, Mac and Windows (system emoji differ on each).
// The extension has an identical copy at extension/ab-emoji.js; a test checks
// they match. Edit this file, then copy it there.
//
// Use: emoji("hand") returns inline SVG markup sized to the text around it.

const C = {
  red: "#EF3434",
  redDark: "#C4221F",
  amber: "#F7B733",
  amberDark: "#E0951A",
  cream: "#FFE7A8",
  blue: "#3B82F6",
  blueDark: "#1D4ED8",
  sky: "#DBEAFE",
  green: "#22A35A",
  greenDark: "#17773F",
  ink: "#2B2B30",
  gray: "#8E8E93",
  light: "#E4E4E9",
  white: "#FFFFFF",
  orange: "#F27A1A"
};

const SHAPES = {
  // Raised hand
  hand: `
    <rect x="8.4" y="6.2" width="3.6" height="13" rx="1.8" fill="${C.amber}"/>
    <rect x="12.4" y="3.2" width="3.6" height="15" rx="1.8" fill="${C.amber}"/>
    <rect x="16.4" y="3.8" width="3.6" height="15" rx="1.8" fill="${C.amber}"/>
    <rect x="20.4" y="6.8" width="3.6" height="13" rx="1.8" fill="${C.amber}"/>
    <rect x="3.6" y="13.2" width="3.6" height="10" rx="1.8" fill="${C.amber}" transform="rotate(-38 5.4 18.2)"/>
    <path d="M8.4 15h15.6v5.5c0 5-3.6 8.5-8.4 8.5h-.4c-4 0-6.8-2.6-6.8-6.6z" fill="${C.amber}"/>
    <path d="M8.6 23.6c.9 3.2 3.4 5.4 6.6 5.4h.4c4.4 0 7.8-3 8.3-7.4-2.6 2.2-6 3-9.3 2.8-2.3-.1-4.3-.4-6-.8z" fill="${C.amberDark}" opacity=".55"/>`,

  // Speech bubble
  chat: `
    <path d="M6 5h20a4 4 0 0 1 4 4v11a4 4 0 0 1-4 4H14l-6.5 5v-5H6a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4z" fill="${C.red}"/>
    <circle cx="10.5" cy="14.5" r="2" fill="${C.white}"/>
    <circle cx="16" cy="14.5" r="2" fill="${C.white}"/>
    <circle cx="21.5" cy="14.5" r="2" fill="${C.white}"/>`,

  // Kudos star
  star: `
    <path d="M16 3.5L19.6 12l9.2.8-6.9 6.1 2 9-7.9-4.7-7.9 4.7 2-9-6.9-6.1 9.2-.8z" fill="${C.amber}" stroke="${C.amberDark}" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M16 7.6l2.2 5.3 3.6.3" fill="none" stroke="${C.cream}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,

  // Got it
  "thumbs-up": `
    <rect x="3.5" y="14" width="6" height="14" rx="2" fill="${C.blue}"/>
    <path d="M12.6 4.2c1.9-.4 3.5 1 3.5 2.9V13h8.6a3 3 0 0 1 3 3.4l-1.3 8.6a3.4 3.4 0 0 1-3.4 2.9H11V14.3l1.6-3.4z" fill="${C.amber}"/>
    <path d="M18 18h9M18 22h8.4" stroke="${C.amberDark}" stroke-width="1.5" stroke-linecap="round"/>`,

  // Kind of (unsure face)
  unsure: `
    <circle cx="16" cy="16" r="13" fill="${C.amber}"/>
    <circle cx="11.5" cy="14" r="1.8" fill="${C.ink}"/>
    <circle cx="20.5" cy="14" r="1.8" fill="${C.ink}"/>
    <path d="M9 9.8l4-1.3M19 8.8l4 .6" stroke="${C.ink}" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M11 21.5c2-1.6 4.4-.2 6.2-1.4 1.2-.8 2.4-.9 3.8-.3" fill="none" stroke="${C.ink}" stroke-width="1.8" stroke-linecap="round"/>`,

  // I'm lost (life ring)
  lifebuoy: `
    <circle cx="16" cy="16" r="10.2" fill="none" stroke="${C.white}" stroke-width="7"/>
    <circle cx="16" cy="16" r="10.2" fill="none" stroke="${C.red}" stroke-width="7" stroke-dasharray="8 8" stroke-dashoffset="4"/>
    <circle cx="16" cy="16" r="13.7" fill="none" stroke="${C.redDark}" stroke-width="1"/>
    <circle cx="16" cy="16" r="6.7" fill="none" stroke="${C.redDark}" stroke-width="1"/>`,

  // Stopwatch
  timer: `
    <rect x="13" y="2.5" width="6" height="3.4" rx="1.2" fill="${C.blueDark}"/>
    <rect x="23.4" y="6" width="3.4" height="3" rx="1" fill="${C.blueDark}" transform="rotate(45 25.1 7.5)"/>
    <circle cx="16" cy="18" r="11.5" fill="${C.blue}"/>
    <circle cx="16" cy="18" r="8.6" fill="${C.white}"/>
    <path d="M16 18V12.4" stroke="${C.red}" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="16" cy="18" r="1.6" fill="${C.ink}"/>`,

  // Announcement
  megaphone: `
    <path d="M5 13h5l12-7v20l-12-7H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z" fill="${C.red}"/>
    <path d="M7 19.5h4.6l1.6 6.2a1.6 1.6 0 0 1-1.6 2H10a1.6 1.6 0 0 1-1.6-1.2z" fill="${C.redDark}"/>
    <path d="M25.5 12.5c1.2.9 1.9 2.1 1.9 3.5s-.7 2.6-1.9 3.5M27.6 9c2 1.8 3 4.3 3 7s-1 5.2-3 7" fill="none" stroke="${C.amber}" stroke-width="1.8" stroke-linecap="round"/>`,

  // Poll
  poll: `
    <rect x="3" y="27" width="26" height="2.4" rx="1.2" fill="${C.ink}"/>
    <rect x="5" y="15" width="6" height="11" rx="1.6" fill="${C.blue}"/>
    <rect x="13" y="5" width="6" height="21" rx="1.6" fill="${C.red}"/>
    <rect x="21" y="11" width="6" height="15" rx="1.6" fill="${C.amber}"/>`,

  // Exit ticket
  ticket: `
    <path d="M4 8h24a1.5 1.5 0 0 1 1.5 1.5v3.7a2.8 2.8 0 0 0 0 5.6v3.7A1.5 1.5 0 0 1 28 24H4a1.5 1.5 0 0 1-1.5-1.5v-3.7a2.8 2.8 0 0 0 0-5.6V9.5A1.5 1.5 0 0 1 4 8z" fill="${C.amber}"/>
    <path d="M21 9.8v12.4" stroke="${C.amberDark}" stroke-width="1.5" stroke-dasharray="1.8 1.8"/>
    <path d="M7 13h10M7 16.5h8M7 20h6" stroke="${C.white}" stroke-width="1.8" stroke-linecap="round"/>`,

  // Link
  link: `
    <rect x="2.8" y="11.2" width="15.5" height="9.6" rx="4.8" fill="none" stroke="${C.blue}" stroke-width="3" transform="rotate(-35 10.5 16)"/>
    <rect x="13.7" y="11.2" width="15.5" height="9.6" rx="4.8" fill="none" stroke="${C.blueDark}" stroke-width="3" transform="rotate(-35 21.5 16)"/>`,

  // Results going up
  "chart-up": `
    <rect x="3" y="27" width="26" height="2.4" rx="1.2" fill="${C.ink}"/>
    <rect x="5" y="19" width="5" height="7" rx="1.4" fill="${C.sky}"/>
    <rect x="13.5" y="15" width="5" height="11" rx="1.4" fill="${C.sky}"/>
    <rect x="22" y="10" width="5" height="16" rx="1.4" fill="${C.sky}"/>
    <path d="M4.5 17l7-6 5 4L27 5.5" fill="none" stroke="${C.green}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M21.5 5h6v6" fill="none" stroke="${C.green}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`,

  // Done / present / approved
  check: `
    <circle cx="16" cy="16" r="13" fill="${C.green}"/>
    <path d="M9.5 16.5l4.4 4.4 8.6-9.4" fill="none" stroke="${C.white}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,

  // Unblock request
  unlock: `
    <path d="M9 14V9.5a6 6 0 0 1 11.6-2.2" fill="none" stroke="${C.gray}" stroke-width="3" stroke-linecap="round"/>
    <rect x="5" y="14" width="22" height="15" rx="3.5" fill="${C.amber}"/>
    <circle cx="16" cy="20.5" r="2.4" fill="${C.amberDark}"/>
    <rect x="15" y="21" width="2" height="4.4" rx="1" fill="${C.amberDark}"/>`,

  // Blocked site
  blocked: `
    <circle cx="16" cy="16" r="11.5" fill="${C.white}" stroke="${C.red}" stroke-width="3.6"/>
    <path d="M8.2 8.2l15.6 15.6" stroke="${C.red}" stroke-width="3.6" stroke-linecap="round"/>`,

  // ---------- Website categories ----------
  social: `
    <circle cx="11" cy="10.5" r="4.5" fill="${C.blue}"/>
    <path d="M2.5 26c0-5 3.8-9 8.5-9s8.5 4 8.5 9z" fill="${C.blue}"/>
    <circle cx="22" cy="12" r="4" fill="${C.red}"/>
    <path d="M15.5 26.5c.4-4.6 3-7.8 6.5-7.8 3.8 0 7 3.5 7 7.8z" fill="${C.red}"/>`,
  games: `
    <path d="M9 9h14a7 7 0 0 1 6.8 8.6l-1.2 5.1a3.5 3.5 0 0 1-6.1 1.4L20 21h-8l-2.5 3.1a3.5 3.5 0 0 1-6.1-1.4l-1.2-5.1A7 7 0 0 1 9 9z" fill="${C.ink}"/>
    <path d="M9.5 12.5v5M7 15h5" stroke="${C.white}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="21.5" cy="13.5" r="1.6" fill="${C.red}"/>
    <circle cx="24.5" cy="16.5" r="1.6" fill="${C.amber}"/>`,
  adult: `
    <circle cx="16" cy="16" r="13" fill="${C.red}"/>
    <path d="M7.6 12.2l2.2-1.2V21" fill="none" stroke="${C.white}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="16" cy="13.3" r="2.4" fill="none" stroke="${C.white}" stroke-width="2"/>
    <circle cx="16" cy="18.5" r="2.8" fill="none" stroke="${C.white}" stroke-width="2"/>
    <path d="M24 13v6M21 16h6" stroke="${C.white}" stroke-width="2.2" stroke-linecap="round"/>`,
  streaming: `
    <path d="M12 3.5l4 4 4-4" fill="none" stroke="${C.gray}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="3" y="7.5" width="26" height="18" rx="3.5" fill="${C.ink}"/>
    <rect x="5.5" y="10" width="21" height="13" rx="2" fill="${C.blue}"/>
    <path d="M14 13.2v6.6l5.4-3.3z" fill="${C.white}"/>
    <rect x="10" y="26.5" width="12" height="2.4" rx="1.2" fill="${C.gray}"/>`,
  shopping: `
    <path d="M11 11V9a5 5 0 0 1 10 0v2" fill="none" stroke="${C.redDark}" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M6.5 11h19l1.5 15.5a2.5 2.5 0 0 1-2.5 2.7h-17A2.5 2.5 0 0 1 5 26.5z" fill="${C.red}"/>
    <path d="M12 16a4 4 0 0 0 8 0" fill="none" stroke="${C.white}" stroke-width="2" stroke-linecap="round"/>`,
  envelope: `
    <rect x="3" y="7" width="26" height="18" rx="3" fill="${C.white}" stroke="${C.blue}" stroke-width="2"/>
    <path d="M4.5 9l11.5 8.5L27.5 9" fill="none" stroke="${C.blue}" stroke-width="2" stroke-linejoin="round"/>`,
  news: `
    <rect x="3" y="5" width="22" height="22" rx="2.5" fill="${C.white}" stroke="${C.gray}" stroke-width="1.6"/>
    <path d="M25 11h2.5a1.5 1.5 0 0 1 1.5 1.5v12a2.5 2.5 0 0 1-5 0z" fill="${C.light}"/>
    <rect x="6.5" y="8.5" width="15" height="4" rx="1" fill="${C.ink}"/>
    <rect x="6.5" y="15" width="6.5" height="6.5" rx="1" fill="${C.red}"/>
    <path d="M15.5 16h6M15.5 19h6M6.5 24h15" stroke="${C.gray}" stroke-width="1.5" stroke-linecap="round"/>`,
  sports: `
    <circle cx="16" cy="16" r="13" fill="${C.orange}"/>
    <path d="M3 16h26M16 3v26M7 6.5c4 3 4 16 0 19M25 6.5c-4 3-4 16 0 19" fill="none" stroke="${C.ink}" stroke-width="1.5"/>`,
  music: `
    <path d="M12 23V8l14-3.5v15" fill="none" stroke="${C.blueDark}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M12 9.5l14-3.5" stroke="${C.blueDark}" stroke-width="4"/>
    <ellipse cx="8.5" cy="23.5" rx="4" ry="3.2" fill="${C.blue}" transform="rotate(-18 8.5 23.5)"/>
    <ellipse cx="22.5" cy="20" rx="4" ry="3.2" fill="${C.blue}" transform="rotate(-18 22.5 20)"/>`,
  robot: `
    <path d="M16 3.5v4" stroke="${C.gray}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="16" cy="3.5" r="2" fill="${C.red}"/>
    <rect x="5" y="8" width="22" height="18" rx="5" fill="${C.light}" stroke="${C.gray}" stroke-width="1.4"/>
    <rect x="2" y="14" width="3" height="6" rx="1.2" fill="${C.gray}"/>
    <rect x="27" y="14" width="3" height="6" rx="1.2" fill="${C.gray}"/>
    <circle cx="11.5" cy="15.5" r="2.6" fill="${C.blue}"/>
    <circle cx="20.5" cy="15.5" r="2.6" fill="${C.blue}"/>
    <path d="M11.5 21.5h9" stroke="${C.ink}" stroke-width="1.8" stroke-linecap="round"/>`,
  vpn: `
    <path d="M16 3l11 4v8c0 7-4.8 12-11 14C9.8 27 5 22 5 15V7z" fill="${C.ink}"/>
    <circle cx="16" cy="14" r="3.2" fill="${C.amber}"/>
    <path d="M16 16.5v5.5M16 19.5h2.6" stroke="${C.amber}" stroke-width="2.2" stroke-linecap="round"/>`,
  gambling: `
    <rect x="5" y="5" width="22" height="22" rx="5" fill="${C.red}"/>
    <circle cx="11" cy="11" r="2" fill="${C.white}"/>
    <circle cx="21" cy="11" r="2" fill="${C.white}"/>
    <circle cx="16" cy="16" r="2" fill="${C.white}"/>
    <circle cx="11" cy="21" r="2" fill="${C.white}"/>
    <circle cx="21" cy="21" r="2" fill="${C.white}"/>`
};

export const EMOJI_NAMES = Object.freeze(Object.keys(SHAPES));

// label: read out by screen readers; leave empty when the text beside it says the same.
export function emoji(name, { label = "", className = "" } = {}) {
  const shape = SHAPES[name];
  if (!shape) return "";
  const a11y = label ? `role="img" aria-label="${String(label).replace(/"/g, "&quot;")}"` : 'aria-hidden="true"';
  return `<svg class="ab-emoji${className ? ` ${className}` : ""}" viewBox="0 0 32 32" ${a11y} focusable="false">${shape}</svg>`;
}
