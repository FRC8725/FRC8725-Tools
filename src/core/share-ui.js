/** 分享代碼的兩個對話框：顯示代碼、貼上代碼。 */
import { openDialog } from '../ui/dialog.js';
import { toast, toastSuccess } from '../ui/toast.js';
import { escapeHtml, setFieldError } from '../ui/dom.js';
import { copyText, decodeCode, encodeCode } from './share.js';
import { t } from './i18n.js';

/** 開對話框就先試著複製；瀏覽器不允許時代碼已全選，使用者可以自己按 Ctrl+C。 */
export async function shareCode(kind, data) {
  const code = await encodeCode(kind, data);
  openDialog({
    title: t('codeShowTitle'),
    body: `
      <div class="stack">
        <p>${escapeHtml(t('codeShowHelp'))}</p>
        <div class="field"><label class="field-label" for="share-code">${escapeHtml(t('codeShowLabel'))}</label>
        <textarea id="share-code" class="mono" rows="5" readonly data-autofocus>${escapeHtml(code)}</textarea></div>
        <p class="muted" role="status" data-status></p>
      </div>`,
    footer: `
      <button class="button button--ghost" type="button" data-dialog-close>${escapeHtml(t('codeShowClose'))}</button>
      <button class="button button--primary" type="button" data-copy>${escapeHtml(t('codeShowCopy'))}</button>`,
    onMount(dialog) {
      const area = dialog.querySelector('textarea');
      const status = dialog.querySelector('[data-status]');
      const copy = async () => {
        const ok = await copyText(code);
        status.textContent = t(ok ? 'codeShowCopied' : 'codeShowManual');
        area.focus();
        area.select();
        if (ok) toastSuccess(t('codeCopied'));
      };
      area.addEventListener('focus', () => area.select());
      area.addEventListener('click', () => area.select());
      dialog.querySelector('[data-copy]').addEventListener('click', copy);
      copy();
    },
  });
}

/** 貼上代碼；onLoad(decoded) 回傳 false 表示內容不能用。 */
export function pasteDialog(onLoad) {
  openDialog({
    title: t('codeDlgTitle'),
    body: `
      <form class="stack" novalidate>
        <p>${escapeHtml(t('codeDlgHelp'))}</p>
        <div class="field"><label class="field-label" for="paste-code">${escapeHtml(t('codeDlgLabel'))}</label>
        <input type="text" id="paste-code" name="code" class="mono" autocomplete="off" spellcheck="false" placeholder="8725B1z.…"></div>
      </form>`,
    footer: `
      <button class="button button--ghost" type="button" data-dialog-close>${escapeHtml(t('cancel'))}</button>
      <button class="button button--primary" type="button" data-load>${escapeHtml(t('codeDlgLoad'))}</button>`,
    onMount(dialog, close) {
      const form = dialog.querySelector('form');
      const load = async () => {
        const decoded = await decodeCode(form.elements.code.value);
        if (decoded && onLoad(decoded) !== false) { close(); return; }
        setFieldError(form, 'code', t('codeDlgBad'));
        form.elements.code.focus();
      };
      form.addEventListener('submit', (event) => { event.preventDefault(); load(); });
      form.addEventListener('input', () => setFieldError(form, 'code', ''));
      dialog.querySelector('[data-load]').addEventListener('click', load);
    },
  });
}

export const toastBadCode = () => toast(t('codeDlgBad'), 'error');
