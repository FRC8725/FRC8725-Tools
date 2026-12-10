// 分享代碼對話框：把代碼直接顯示出來（可選取的文字框＋複製按鈕）。
// 嵌在別的網頁或剪貼簿被擋時，使用者仍可手動全選複製。
import { openDialog } from './ui/dialog.js';
import { escapeHtml } from './ui/dom.js';
import { copyText } from './share.js';

export function showCodeDialog(code, t, toast) {
  openDialog({
    title: t('codeShowTitle'),
    body: `<p class="mb-note">${escapeHtml(t('codeShowHelp'))}</p>
      <label class="field-label" for="shareCodeOut">${escapeHtml(t('codeShowLabel'))}</label>
      <textarea id="shareCodeOut" class="share-code-input" readonly spellcheck="false">${escapeHtml(code)}</textarea>
      <p class="mb-note" id="shareCodeOutMsg" role="status"></p>`,
    footer: `<button class="button button--ghost" type="button" data-dialog-close>${escapeHtml(t('codeShowClose'))}</button>
      <button class="button button--primary" type="button" id="shareCodeCopy">${escapeHtml(t('codeShowCopy'))}</button>`,
    onMount(dialog) {
      const ta = dialog.querySelector('#shareCodeOut');
      const msg = dialog.querySelector('#shareCodeOutMsg');
      const selectAll = () => { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); };
      ta.addEventListener('focus', selectAll);
      ta.addEventListener('click', selectAll);
      setTimeout(selectAll, 50);
      dialog.querySelector('#shareCodeCopy').addEventListener('click', async () => {
        const ok = await copyText(code);
        msg.textContent = t(ok ? 'codeShowCopied' : 'codeShowManual');
        msg.className = ok ? 'mb-note mb-good' : 'mb-note mb-bad';
        if (ok && toast) toast(t('mbCodeCopied'));
        if (!ok) selectAll();
      });
    }
  });
}
