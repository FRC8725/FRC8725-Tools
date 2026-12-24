// 首頁：隊伍介紹＋每個工具一張卡片（封面圖、名稱、一句說明、狀態）
import { escapeHtml } from './ui/dom.js';

const TOOLS = [
  { id: 'belt', href: '#/belt', status: 'stable' },
  { id: 'chain', href: '#/chain', status: 'stable' },
  { id: 'ratio', href: '#/ratio', status: 'stable' },
  { id: 'gearcd', href: '#/gearcd', status: 'stable' },
  { id: 'mech', href: '#/mech', status: 'beta' },
  { id: 'tip', href: '#/tip', status: 'beta' },
  { id: 'spring', href: '#/spring', status: 'beta' },
  { id: 'counter', href: '#/counter', status: 'exp' }
];
// 計算工具以外的整理工具，跟左側選單一樣分開放
const EXTRA_TOOLS = [
  { id: 'parts', href: '#/parts', status: 'stable' },
  { id: 'nest', href: '#/nest', status: 'beta' }
];
const STATUS_CLASS = { stable: 'badge badge--success', beta: 'badge badge--warning', exp: 'badge badge--neutral' };

export function createHome({ t }) {
  const root = document.getElementById('homeView');
  const card = x => `
            <a class="home-card" href="${x.href}" data-home-go="${x.href}">
              <span class="home-card-cover"><img src="assets/images/home/${x.id}.webp" alt="" width="640" height="360" loading="lazy"></span>
              <span class="home-card-body">
                <span class="home-card-title">${escapeHtml(t('homeTool_' + x.id))}</span>
                <span class="home-card-desc">${escapeHtml(t('homeToolDesc_' + x.id))}</span>
                <span class="${STATUS_CLASS[x.status]}">${escapeHtml(t('homeStatus_' + x.status))}</span>
              </span>
            </a>`;
  const toolSection = (titleKey, subKey, list) => `
      <section class="home-tools" aria-labelledby="${titleKey}">
        <div class="home-section-head">
          <h2 id="${titleKey}">${escapeHtml(t(titleKey))}</h2>
          <p>${escapeHtml(t(subKey))}</p>
        </div>
        <div class="home-grid">${list.map(card).join('')}</div>
      </section>`;
  function render() {
    root.innerHTML = `
      <section class="home-hero" aria-labelledby="homeTitle">
        <img class="home-hero-logo" src="assets/images/logo.png" alt="" width="120" height="120">
        <div class="home-hero-copy">
          <p class="home-kicker">${escapeHtml(t('homeKicker'))}</p>
          <h2 id="homeTitle">${escapeHtml(t('homeTitle'))}</h2>
          <p class="home-lead">${escapeHtml(t('homeLead'))}</p>
          <p class="home-lead">${escapeHtml(t('homeTeamIntro'))}</p>
          <h3 class="home-facts-title">${escapeHtml(t('homeFactsTitle'))}</h3>
          <ul class="home-facts">
            ${['2026', '2025', '2024', '2023', '2022'].map(y => `<li>${escapeHtml(t('homeFact' + y))}</li>`).join('')}
          </ul>
          <p class="home-placeholder">${escapeHtml(t('homeTeamPlaceholder'))}</p>
        </div>
      </section>
      ${toolSection('homeToolsTitle', 'homeToolsSub', TOOLS)}
      ${toolSection('homeExtraTitle', 'homeExtraSub', EXTRA_TOOLS)}`;
  }
  return {
    activate() { render(); root.hidden = false; root.scrollTop = 0; },
    deactivate() { root.hidden = true; },
    refresh() { if (!root.hidden) render(); }
  };
}
