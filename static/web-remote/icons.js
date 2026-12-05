// Crisp inline SVG icon library matching Android AgentoWebGlyph & agento_*.xml drawables verbatim.
// Uses exact viewport (0 0 24 24), stroke widths, and solid fills from android/core/designsystem/src/main/res/drawable/.

const ICON_PATHS = {
  chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V9.5"/><path d="M9.5 20.5V14h5v6.5"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51.92H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4.2a2 2 0 0 1 1.5.68l1.1 1.24a2 2 0 0 0 1.5.68h4.7A2.5 2.5 0 0 1 21 10.1v7.4A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/>',
  'folder-solid': '<path d="M3 6.75A2.25 2.25 0 0 1 5.25 4.5h4.05c.6 0 1.17.24 1.59.66l1.02 1.02c.28.28.66.44 1.06.44h5.78A2.25 2.25 0 0 1 21 8.87v8.38A2.25 2.25 0 0 1 18.75 19.5H5.25A2.25 2.25 0 0 1 3 17.25V6.75z" fill="currentColor" stroke="none"/>',
  'folder-plus': '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4.2a2 2 0 0 1 1.5.68l1.1 1.24a2 2 0 0 0 1.5.68h4.7A2.5 2.5 0 0 1 21 10.1v7.4A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M12 11v5"/><path d="M9.5 13.5h5"/>',
  'new-chat': '<path d="M12 5v14M5 12h14" stroke-width="2.1"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2.2"/><path d="M8 20h8"/><path d="M12 16v4"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.4"/><path d="M11 18h2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13 13 0 0 1 0 18"/><path d="M12 3a13 13 0 0 0 0 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8.5-3 8.5h18s-3-1.5-3-8.5"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/>',
  // Exact agento_refresh.xml (two curved arrows)
  refresh: '<path d="M21 12a9 9 0 0 1-15.3 6.4L3 16M3 21v-5h5M3 12A9 9 0 0 1 18.3 5.6L21 8M21 3v5h-5" stroke-width="1.95"/>',
  usage: '<path d="M4 20V14"/><path d="M10 20V8"/><path d="M16 20V11"/><path d="M22 20V5"/>',
  shield: '<path d="M12 3l7.5 3v6c0 4.6-3.2 7.8-7.5 9-4.3-1.2-7.5-4.4-7.5-9V6L12 3z"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18h1.5a2.5 2.5 0 0 0 0-5H13a1.5 1.5 0 0 1 0-3h3.2A4.8 4.8 0 0 0 21 8.2C21 5.2 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  language: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8"/><path d="M3.6 15h16.8"/><path d="M11.5 3a14.5 14.5 0 0 0 0 18"/><path d="M12.5 3a14.5 14.5 0 0 1 0 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><circle cx="12" cy="8.5" r=".7" fill="currentColor" stroke="none"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.9l7.6-4.8"/><path d="M8.2 13.1l7.6 4.8"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7.5 9.5l3 2.5-3 2.5"/><path d="M12.5 14.5h4"/>',
  // Exact agento_microphone.xml (solid filled capsule + stem)
  microphone: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM17 11a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2z" fill="currentColor" stroke="none"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6" stroke-width="2.1"/>',
  // Exact agento_arrow_left.xml
  'chevron-left': '<path d="M15 18l-6-6 6-6" stroke-width="2.1"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6" stroke-width="2.1"/>',
  close: '<path d="M6 6l12 12M18 6L6 18" stroke-width="2.1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="2.2"/>',
  pin: '<path d="M14.5 4.5l5 5-2 2-2.5-.5-4 4 .5 2.5-1.5 1.5-3.2-3.2L4 19l3.2-2.8L4 13l1.5-1.5L8 12l4-4-.5-2.5z"/>',
  edit: '<path d="M14.5 5.5l4 4L8 20H4v-4L14.5 5.5z"/>',
  trash: '<path d="M4 7h16"/><path d="M9.5 4h5"/><path d="M7 7l1 13h8l1-13"/>',
  // Exact agento_more_horizontal.xml (3 solid circles r=1.75)
  more: '<circle cx="6" cy="12" r="1.75" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.75" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.75" fill="currentColor" stroke="none"/>',
  'sign-out': '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M15 16l4-4-4-4"/><path d="M19 12H9"/>',
  sparkle: '<path d="M12 3l2.2 6.2L20.5 11.5l-6.3 2.3L12 20l-2.2-6.2L3.5 11.5l6.3-2.3z"/>',
  'sparkle-solid': '<path d="M12 2.5l2.35 6.65L21 11.5l-6.65 2.35L12 20.5l-2.35-6.65L3 11.5l6.65-2.35L12 2.5z" fill="currentColor" stroke="none"/>',
  // Exact agento_copy.xml
  copy: '<path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/><path d="M10 8h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z"/>',
  // Exact agento_stop.xml (solid rounded square)
  stop: '<path d="M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" fill="currentColor" stroke="none"/>',
  sliders: '<path d="M4 7h16"/><path d="M4 17h16"/><circle cx="9" cy="7" r="2.2" fill="var(--surface-solid)"/><circle cx="15" cy="17" r="2.2" fill="var(--surface-solid)"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3v3h-3z"/><path d="M20 14v3h-1"/><path d="M14 20h7v-1"/>',
  // Upward arrow matching AgentoSendButton
  'triangle-send': '<path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" stroke-width="2.3"/>',
  // Branch / Fork icon matching agento_branch.xml
  fork: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M18 8.5c0 4-3 5.5-12 5.5"/>',
  // Exact Android OpposingCornersIcon (AgentUiComponents.kt:1624-1657 — two L-corners ONLY, no diagonal!)
  expand: '<path d="M14.5 2.5H21.5V9.5M2.5 14.5V21.5H9.5" stroke-width="2.2"/>',
  // Exact Android ContractingCornersIcon (AgentUiComponents.kt:1660-1693 — two inward L-corners)
  compress: '<path d="M21.5 9.5H14.5V2.5M2.5 14.5H9.5V21.5" stroke-width="2.2"/>',
  // Exact Android ComposerActionSheet & EmptyConversationSuggestionRail glyphs
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/><path d="M20.5 15.5l-4.5-4.5-6.5 6.5"/><path d="M12.5 14.5l-2.5-2.5-4.5 4.5"/>',
  file: '<path d="M14 3.5H7.5A2 2 0 0 0 5.5 5.5v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5L14 3.5z"/><path d="M14 3.5V8.5h4.5"/><path d="M9 13h6M9 16.5h4"/>',
  'target-arrow': '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  report: '<path d="M4 19h16M7 15v-4M12 15V7M17 15v-6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  'external-link': '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/>',
  'site-github': '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
  'site-package': '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05"/><path d="M12 22.08V12"/>',
  'site-cloud': '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
  'site-video': '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" stroke="none"/>',
  'site-doc': '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  'site-social': '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94"/>',
};

export function createIconSvg(name, size = 20) {
  const path = ICON_PATHS[name] || ICON_PATHS.info;
  const tpl = document.createElement('template');
  tpl.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  return tpl.content.firstElementChild;
}

export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    const name = el.getAttribute('data-icon');
    if (!name || el.dataset.iconHydrated === name) continue;
    const size = Number(el.getAttribute('data-icon-size')) || 20;
    el.replaceChildren(createIconSvg(name, size));
    el.dataset.iconHydrated = name;
  }
}
