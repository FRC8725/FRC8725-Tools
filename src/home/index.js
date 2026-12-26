/** 首頁：隊伍介紹與工具卡片。卡片內容來自 tools.json。 */
import { escapeHtml } from '../ui/dom.js';
import { badge } from '../ui/components.js';
import { allTools } from '../core/registry.js';
import { statusBadge } from '../core/tool-page.js';
import { t, pick } from '../core/i18n.js';
import './text.js';

const YEARS = [2026, 2025, 2024, 2023, 2022];
const e = (key) => escapeHtml(t(key));

const card = (tool) => `
  <a class="x-tool-card" href="#${tool.route}">
    <img src="${tool.cover}" alt="" width="640" height="360" loading="lazy">
    <span class="x-tool-card-copy">
      <span class="x-tool-card-title"><strong>${escapeHtml(pick(tool.title))}</strong>${statusBadge(tool) || badge({ label: t('status_stable'), tone: 'success' })}</span>
      <span class="muted">${escapeHtml(pick(tool.summary))}</span>
    </span>
  </a>`;

const section = (group, title, note) => `
  <section class="x-home-section">
    <div><h2>${e(title)}</h2><p class="muted">${e(note)}</p></div>
    <div class="x-tool-grid">${allTools().filter((tool) => tool.group === group).map(card).join('')}</div>
  </section>`;

export function homePage(node) {
  node.innerHTML = `
    <div class="page">
      <header class="page-head"><h1 class="page-title">${e('homeTitle')}</h1></header>
      ${section('tools', 'homeToolsTitle', 'homeToolsSub')}
      ${section('extra', 'homeExtraTitle', 'homeExtraSub')}
      <section class="card x-about">
        <img src="assets/images/logo.png" alt="" width="96" height="96">
        <div class="stack">
          <h2>${e('homeKicker')}</h2>
          <p>${e('homeTeamIntro')}</p>
          <p>${e('homeLead')}</p>
          <h3>${e('homeFactsTitle')}</h3>
          <ul>${YEARS.map((year) => `<li>${e(`homeFact${year}`)}</li>`).join('')}</ul>
          <p class="muted">${e('homeTeamPlaceholder')}</p>
        </div>
      </section>
    </div>`;
}
