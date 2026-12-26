/** 齒輪齒數計數器（實驗）：相機、照片或模擬畫面 → 辨識齒數 → 使用者確認後存成樣本。 */
import { escapeHtml, icon, qs } from '../../ui/dom.js';
import { emptyState, selectField, statCard } from '../../ui/components.js';
import { confirmDialog } from '../../ui/dialog.js';
import { toast, toastError, toastSuccess } from '../../ui/toast.js';
import { createStage, palette } from '../../core/canvas.js';
import { setHtml, notices, bindTabs, panelHtml, tabCount } from '../../core/view.js';
import { t } from '../../core/i18n.js';
import { analyze, WIDTH, HEIGHT } from './vision.js';
import { createRecognizer } from './recognizer.js';
import { drawMarks, drawSimulated } from './drawing.js';
import './text.js';

const DEFAULTS = { roi: 'auto', polarity: 'auto', threshold: 0, prominence: 16, simTeeth: 28 };
const settings = { ...DEFAULTS }; // 換頁後保留
let photo = null;
let source = 'camera'; // 'camera' | 'sim' | 'photo'

const isPhone = () => /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 2 && /Macintosh/.test(navigator.userAgent));
const canvasOf = (width, height) => Object.assign(document.createElement('canvas'), { width, height });

export function mount(body, { signal }) {
  const e = (key, vars) => escapeHtml(t(key, vars));
  const recognizer = createRecognizer();
  const phone = isPhone();
  const frame = canvasOf(WIDTH, HEIGHT); // 縮小後拿去辨識的畫面
  const frameCtx = frame.getContext('2d', { willReadFrequently: true });
  const sim = canvasOf(640, 480);
  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  let facing = phone ? 'environment' : 'user';
  let deviceId = 'auto';
  let stream = null;
  let request = 0; // 相機要求的編號；晚到的串流直接關掉
  let frozen = false;
  let result = null;
  let pending = null; // 等使用者回答的樣本
  let quietUntil = performance.now() + 1200;
  let loop = 0;
  let lastFrame = 0;
  let fps = 60;
  let nextReadout = 0;
  let angle = 0;

  const slider = (id, key, min, max, unit = '') => `<div class="field x-wide"><div class="x-range-head"><label class="field-label" for="${id}">${e(key)}</label><output class="num" for="${id}" data-out="${id}" data-unit="${unit}"></output></div><input class="x-range" type="range" id="${id}" name="${id}" min="${min}" max="${max}" step="1"></div>`;
  body.innerHTML = `
    <div class="x-bench">
      ${panelHtml([
        { id: 'camera', label: t('tabCamera'), html: `
          <section class="x-group"><h2>${e('camCard2Title')}</h2>
            <div class="field"><label class="field-label" for="device">${e('lblCamDeviceSelect')}</label><div class="select-wrap"><select id="device"><option value="auto">${e('optCamAuto')}</option></select>${icon('icon-chevron-down')}</div></div>
            <div class="button-group">
              <button class="button button--sm" type="button" data-act="flip">${icon('icon-refresh')}${e('btnCamSwitchFacing')}</button>
              <button class="button button--sm" type="button" data-act="photo">${icon('icon-upload')}${e('btnCamUploadImg')}</button>
              <button class="button button--sm" type="button" data-act="sim"></button>
            </div>
            <input type="file" class="visually-hidden" tabindex="-1" id="photo-file" accept="image/*" aria-label="${e('camPhotoAria')}">
            <div data-sim-panel hidden>${slider('simTeeth', 'lblSimTeeth', 8, 84, 'T')}</div>
          </section>
          <section class="x-group"><h2>${e('camCard3Title')}</h2>
            <div class="x-fields">
              ${selectField({ id: 'roi', name: 'roi', label: t('lblCamRoiMode'), options: [['auto', t('optRoiAuto')], ['guide', t('optRoiGuide')]] })}
              ${selectField({ id: 'polarity', name: 'polarity', label: t('lblCamPolarity'), options: [['auto', t('optPolAuto')], ['dark', t('optPolDark')], ['light', t('optPolLight')]] })}
              ${slider('threshold', 'lblCamThresh', -55, 55)}
              ${slider('prominence', 'lblCamProminence', 6, 45, '%')}
            </div>
            <button class="button button--sm button--ghost" type="button" data-act="reset">${icon('icon-refresh')}${e('c_reset')}</button>
          </section>` },
        { id: 'samples', label: t('tabSamples'), html: '<div data-samples></div>' },
      ], t('panelLabel'))}
      <div class="x-stage">
        <div class="grid grid--stats x-stats" data-stats></div>
        <section class="card card--flush x-board" aria-label="${e('camCanvasAria')}">
          <div class="x-board-bar">
            <div class="row"><button class="button button--sm button--primary" type="button" data-act="capture">${icon('icon-check')}${e('btnHudCamCapture')}</button><button class="button button--sm" type="button" data-act="freeze"></button></div>
            <span class="muted num" data-source></span>
          </div>
          <div class="x-verify" role="group" aria-label="${e('verifyPopupTitle')}" data-verify hidden></div>
          <canvas class="x-canvas" role="img" aria-label="${e('camCanvasAria')}"></canvas>
          <div class="x-board-foot"><span class="num" data-detail></span></div>
        </section>
        ${notices([{ tone: 'info', html: e('camExperimentalNote') }])}
      </div>
    </div>`;
  const panel = qs('.x-panel', body);
  const verify = qs('[data-verify]', body);
  const button = (act) => qs(`[data-act="${act}"]`, body);
  bindTabs(panel, { current: 'camera', signal, onChange() {} });

  /* ---------- 辨識與繪圖 ---------- */
  const live = () => !frozen && !pending;
  const stage = createStage(qs('canvas', body), { signal, draw });

  function grab() {
    if (source === 'camera' && video.readyState >= 2) frameCtx.drawImage(video, 0, 0, WIDTH, HEIGHT);
    else if (source === 'photo') frameCtx.drawImage(photo, 0, 0, WIDTH, HEIGHT);
    else if (source === 'sim') { drawSimulated(sim, settings.simTeeth, angle); angle += 0.0045; frameCtx.drawImage(sim, 0, 0, WIDTH, HEIGHT); } else return false;
    return true;
  }
  const examine = (counting) => { result = recognizer.read(analyze(frameCtx.getImageData(0, 0, WIDTH, HEIGHT).data, settings), counting); if (result && result.teeth < 6) result = null; };

  function draw() {
    const { ctx, width, height } = stage;
    const colors = palette();
    const [w, h] = source === 'camera' && video.videoWidth ? [video.videoWidth, video.videoHeight] : source === 'photo' ? [photo.naturalWidth, photo.naturalHeight] : [640, 480];
    const scale = Math.min(width / w, height / h);
    const view = { x: (width - w * scale) / 2, y: (height - h * scale) / 2, sx: (w * scale) / WIDTH, sy: (h * scale) / HEIGHT };
    ctx.fillStyle = colors.black;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(frame, view.x, view.y, w * scale, h * scale);
    if (settings.roi === 'guide') {
      ctx.strokeStyle = colors.muted;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.min(w, h) * scale * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (result) drawMarks(stage, result, view);
  }

  function tick(now) {
    loop = requestAnimationFrame(tick);
    const gap = now - lastFrame;
    lastFrame = now;
    if (gap > 0 && gap < 250) fps = fps * 0.9 + Math.min(60, 1000 / gap) * 0.1;
    if (grab()) examine(true);
    stage.paint();
    if (now >= nextReadout) { nextReadout = now + 150; readout(); } // 數字一秒更新約 7 次，看得清楚也不重排版面
    if (now > quietUntil && !recognizer.trusted && recognizer.takeSteady()) ask(true);
  }
  /** 畫面在動才跑迴圈；凍結時只在設定改變時重算一次。 */
  function sync() {
    cancelAnimationFrame(loop);
    loop = 0;
    if (live()) { lastFrame = performance.now(); loop = requestAnimationFrame(tick); } else { examine(false); stage.request(); }
    controls();
    readout();
  }

  /* ---------- 文字 ---------- */
  const accuracy = () => (recognizer.accuracy === null ? t('camAccNone') : t('camAccFmt', { acc: recognizer.accuracy.toFixed(1), n: recognizer.total }));
  function readout() {
    const r = result;
    setHtml(qs('[data-stats]', body), [
      { label: t('camTeeth'), value: r ? `${r.teeth} T` : '--', note: t(!r ? 'camDetectWaiting' : r.confidence >= 80 ? 'camDetectLocked' : 'camDetectTracking'), tone: !r ? '' : r.confidence >= 80 ? 'success' : 'warning' },
      { label: t('camConfPrefix'), value: r ? `${r.confidence}%` : '--', note: t('camBoost', { b: (r?.boost || 0).toFixed(1), n: recognizer.samples.length }) },
      { label: t('camMethods'), value: r ? `${r.peakTeeth} / ${r.specTeeth}` : '-- / --', note: t('camMethodsNote') },
      { label: t('lblCamSysAcc'), value: recognizer.accuracy === null ? '--' : `${recognizer.accuracy.toFixed(1)}%`, note: recognizer.accuracy === null ? t('camAccNone') : t('camAccCount', { n: recognizer.total }) },
    ].map(statCard).join(''));
    qs('[data-detail]', body).textContent = r
      ? `${t('lblCamOuterPx')} ${(r.rTip * 2).toFixed(0)} / ${(r.rRoot * 2).toFixed(0)} px · ${t('camCircularity')} ${r.circularity.toFixed(0)}% · ${live() ? `${Math.round(fps)} FPS` : t('camFrozen')}`
      : t('camAim');
  }
  function controls() {
    const simulated = source === 'sim';
    const still = frozen || source === 'photo';
    setHtml(button('freeze'), `${icon(still ? 'icon-refresh' : 'icon-lock')}${e(still ? 'btnCamResume' : 'btnCamFreeze')}`);
    setHtml(button('sim'), `${icon('icon-cpu')}${e(simulated ? 'btnCamUseRealCam' : 'btnCamToggleSim')}`);
    qs('[data-sim-panel]', body).hidden = !simulated;
    qs('[data-source]', body).textContent = t({ photo: 'camDevPhotoMode', sim: 'camDevSimMode', camera: phone ? 'camDevMobileRear' : 'camDevDesktopCam' }[source]);
    for (const [name, value] of Object.entries(settings)) {
      qs(`#${name}`, panel).value = value;
      const out = qs(`[data-out="${name}"]`, panel);
      if (out) out.textContent = value + out.dataset.unit;
    }
  }
  function renderSamples() {
    const { samples } = recognizer;
    tabCount(panel, 'samples', samples.length);
    setHtml(qs('[data-samples]', panel), `
      <section class="x-group">
        <div class="section-head"><h2>${e('camCard4Title')}</h2><button class="button button--sm button--danger" type="button" data-act="clear"${samples.length || recognizer.total ? '' : ' disabled'}>${e('btnCamClearDb')}</button></div>
        <p class="num">${e('lblDbAccProgress')}：${escapeHtml(accuracy())}</p>
        ${samples.length ? `<ul class="x-saves">${samples.map((s, i) => `<li class="x-save">${/^data:image\//.test(s.thumb) ? `<img class="x-thumb" src="${escapeHtml(s.thumb)}" alt="">` : ''}<span class="x-save-copy"><strong>#${samples.length - i} · ${s.teeth} T</strong><small class="num">${e('camCircularity')} ${escapeHtml(s.circularity || 85)}% · ${escapeHtml(s.time || '')}</small></span></li>`).join('')}</ul>`
          : emptyState({ title: t('camDbEmptyTitle'), description: t('camDbEmpty'), iconName: 'icon-folder', inline: true })}
      </section>`);
  }

  /* ---------- 確認結果 ---------- */
  function thumbnail(r) {
    const out = canvasOf(64, 64);
    const pad = r.rTip * 1.25;
    const x = Math.max(0, Math.round(r.cx - pad)), y = Math.max(0, Math.round(r.cy - pad));
    out.getContext('2d').drawImage(frame, x, y, Math.min(WIDTH - x, Math.round(pad * 2)), Math.min(HEIGHT - y, Math.round(pad * 2)), 0, 0, 64, 64);
    return out.toDataURL('image/jpeg', 0.78);
  }
  /** 停住畫面，請使用者確認齒數。auto：自己跳出來的，不搶焦點。 */
  function ask(auto = false) {
    if (!result) { toast(t('camAim')); return; }
    pending = {
      id: Date.now(), teeth: result.teeth, relDepth: +result.relDepth.toFixed(4), circularity: +result.circularity.toFixed(1),
      confidence: result.confidence, thumb: thumbnail(result), time: new Date().toTimeString().slice(0, 8),
    };
    frozen = true;
    verify.hidden = false;
    verify.innerHTML = `
      <img class="x-thumb" src="${pending.thumb}" alt="">
      <div class="x-verify-copy" role="status"><strong>${e('verifyPopupTitle')} <span class="num">${pending.teeth} T</span></strong><small>${e(recognizer.trusted ? 'verifyPopupReachedDesc' : 'verifyPopupDesc')}</small></div>
      <div class="button-group"><button class="button button--sm button--primary" type="button" data-act="yes">${icon('icon-check')}${e('btnVerifyYes')}</button><button class="button button--sm" type="button" data-act="no">${icon('icon-close')}${e('btnVerifyNo')}</button></div>`;
    if (!auto) qs('[data-act="yes"]', verify).focus();
    sync();
  }
  function closeAsk(resume) {
    pending = null;
    verify.hidden = true;
    if (resume && source !== 'photo') frozen = false;
  }
  function answer(correct) {
    recognizer.answer(correct, pending);
    closeAsk(true);
    quietUntil = performance.now() + (correct ? 4500 : 2500);
    renderSamples();
    sync();
    button('capture').focus();
    if (correct) toastSuccess(t('camSaved', { n: recognizer.samples.length, acc: accuracy() }));
    else toast(t('toastCamVerifyRejected'));
  }

  /* ---------- 畫面來源 ---------- */
  function stopStream() {
    request++;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
  }
  function useSource(next) {
    closeAsk(false);
    source = next;
    frozen = false;
    result = null;
    recognizer.forget();
  }
  async function startCamera() {
    stopStream();
    const mine = request;
    useSource('camera');
    sync();
    try {
      const pick = deviceId === 'auto' ? { facingMode: { ideal: facing } } : { deviceId: { exact: deviceId } };
      const opened = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 30 }, ...pick } });
      if (mine !== request) { opened.getTracks().forEach((track) => track.stop()); return; }
      stream = opened;
      video.srcObject = opened;
      await video.play();
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const select = qs('#device', panel);
      select.innerHTML = `<option value="auto">${e('optCamAuto')}</option>${devices.map((d, i) => `<option value="${escapeHtml(d.deviceId)}">${escapeHtml(d.label || `Camera ${i + 1}`)}</option>`).join('')}`;
      select.value = deviceId;
    } catch {
      if (mine !== request) return;
      stopStream();
      useSource('sim');
      sync();
      toast(t('toastCamFallbackSim'));
    }
  }
  function openPhoto(file) {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      if (signal.aborted) return;
      stopStream();
      photo = image;
      useSource('photo');
      grab();
      examine(true);
      frozen = true;
      if (result) ask(); else { sync(); toast(t('camAim')); }
    };
    image.onerror = () => { URL.revokeObjectURL(url); toastError(t('camPhotoBad')); };
    image.src = url;
  }

  /* ---------- 操作 ---------- */
  const actions = {
    capture: () => ask(),
    freeze() {
      if (source === 'photo') startCamera();
      else if (frozen) { closeAsk(true); sync(); } else if (result) ask(); else { frozen = true; sync(); }
    },
    flip() { facing = facing === 'environment' ? 'user' : 'environment'; deviceId = 'auto'; startCamera(); },
    photo: () => qs('#photo-file', panel).click(),
    sim() { if (source === 'sim') { startCamera(); return; } stopStream(); useSource('sim'); sync(); },
    reset() { Object.assign(settings, DEFAULTS); recognizer.forget(); sync(); toast(t('c_resetDone')); },
    yes: () => answer(true),
    no: () => answer(false),
    async clear() {
      if (!await confirmDialog({ title: t('confirmClearDbTitle'), message: t('confirmClearDbMsg', { n: recognizer.samples.length }), confirmLabel: t('confirmClearDbOk'), cancelLabel: t('cancel') })) return;
      recognizer.clear();
      renderSamples();
      readout();
      toast(t('toastCamDbCleared'));
    },
  };
  body.addEventListener('click', (event) => { const { act } = event.target.closest('[data-act]')?.dataset || {}; if (act) actions[act](); });
  panel.addEventListener('input', (event) => {
    const { id, type, value } = event.target;
    if (type !== 'range') return;
    settings[id] = +value;
    if (id === 'simTeeth') { closeAsk(true); recognizer.forget(); }
    sync();
  });
  panel.addEventListener('change', (event) => {
    const { id, value, files } = event.target;
    if (id === 'device') { deviceId = value; startCamera(); } else if (id === 'photo-file') { if (files[0]) openPhoto(files[0]); event.target.value = ''; } else if (id === 'roi' || id === 'polarity') { settings[id] = value; recognizer.forget(); sync(); }
  });
  // 滾輪微調門檻（設定分頁的滑桿有同樣的功能）
  stage.canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    settings.threshold = Math.max(-55, Math.min(55, settings.threshold + (event.deltaY < 0 ? 2 : -2)));
    sync();
  }, { passive: false });

  renderSamples();
  if (source === 'camera') startCamera();
  else if (source === 'photo') { grab(); frozen = true; sync(); } else sync();

  return {
    report() {
      const r = result || { teeth: 0, peakTeeth: 0, specTeeth: 0, confidence: 0, boost: 0, circularity: 0 };
      return '=== Team 8725 | Gear Tooth Counter Report (experimental) ===\n'
        + `Detected Teeth: ${r.teeth || r.peakTeeth} T (Contour Peak: ${r.peakTeeth}T / Spectral DFT: ${r.specTeeth}T)\n`
        + `Confidence: ${r.confidence.toFixed(1)}% (DB similarity: +${r.boost.toFixed(1)}%) | Circularity: ${r.circularity.toFixed(1)}%\n`
        + `User-verified accuracy: ${accuracy()} | DB samples: ${recognizer.samples.length} | Live Rate: ${Math.round(fps)} FPS\n`;
    },
    cleanup() { cancelAnimationFrame(loop); stopStream(); },
  };
}
