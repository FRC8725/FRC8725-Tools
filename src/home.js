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
const STATUS_CLASS = { stable: 'badge badge--success', beta: 'badge badge--warning', exp: 'badge badge--neutral' };

export function createHome({ t }) {
  const root = document.getElementById('homeView');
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
          <p class="home-source">${escapeHtml(t('homeFactsSource'))}
            <a href="https://frc-events.firstinspires.org/team/8725" target="_blank" rel="noopener">FRC Events</a> ·
            <a href="https://www.thebluealliance.com/team/8725" target="_blank" rel="noopener">The Blue Alliance</a> ·
            <a href="https://frc8725misty.blogspot.com/" target="_blank" rel="noopener">Blog</a></p>
          <p class="home-placeholder">${escapeHtml(t('homeTeamPlaceholder'))}</p>
        </div>
      </section>
      <section class="home-tools" aria-labelledby="homeToolsTitle">
        <div class="home-section-head">
          <h2 id="homeToolsTitle">${escapeHtml(t('homeToolsTitle'))}</h2>
          <p>${escapeHtml(t('homeToolsSub'))}</p>
        </div>
        <div class="home-grid">
          ${TOOLS.map(x => `
            <a class="home-card" href="${x.href}" data-home-go="${x.href}">
              <span class="home-card-cover"><img src="assets/images/home/${x.id}.webp" alt="" width="640" height="360" loading="lazy"></span>
              <span class="home-card-body">
                <span class="home-card-title">${escapeHtml(t('homeTool_' + x.id))}</span>
                <span class="home-card-desc">${escapeHtml(t('homeToolDesc_' + x.id))}</span>
                <span class="${STATUS_CLASS[x.status]}">${escapeHtml(t('homeStatus_' + x.status))}</span>
              </span>
            </a>`).join('')}
        </div>
      </section>`;
  }
  return {
    activate() { render(); root.hidden = false; root.scrollTop = 0; },
    deactivate() { root.hidden = true; },
    refresh() { if (!root.hidden) render(); }
  };
}
