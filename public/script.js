/*
 * kirkify.me — front-end controller.
 * Plain ES2019+ in an IIFE: no globals, no inline handlers, no build step.
 */
(() => {
  'use strict';

  const MAX_BYTES = 10 * 1024 * 1024;
  const UPLOAD_TIMEOUT_MS = 45 * 1000;
  const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const HEIC_TYPES = new Set(['image/heic', 'image/heif']);
  const HEIC_EXTENSION = /\.(heic|heif)$/i;
  const MAX_CONVERT_SIDE = 3000;
  const OUTPUT_PATH_PATTERN = /^\/uploads\/output\/[A-Za-z0-9._-]+$/;
  const EFFECTS = [
    'kirk',
    'beast',
    'tamames',
    'speed',
    'willyrex',
    'netanyahu',
    'vegeta777',
    'vinicius',
    'yamal',
    'rosalia',
    'elonmusk',
    'rubius',
    'listo'
  ];

  const els = {
    layout: document.getElementById('main'),
    workspace: document.getElementById('workspace'),
    uploadPanel: document.getElementById('uploadPanel'),
    resultSection: document.getElementById('resultSection'),
    resultTitle: document.getElementById('resultTitle'),
    resultFrame: document.getElementById('resultFrame'),
    resultImage: document.getElementById('resultImage'),
    originalImage: document.getElementById('originalImage'),
    compareSlider: document.getElementById('compareSlider'),
    compareCaption: document.getElementById('compareCaption'),
    compareHint: document.getElementById('compareHint'),
    downloadBtn: document.getElementById('downloadBtn'),
    shareBtn: document.getElementById('shareBtn'),
    reswapBtn: document.getElementById('reswapBtn'),
    reswapLabel: document.getElementById('reswapLabel'),
    newImageBtn: document.getElementById('newImageBtn'),
    dropZone: document.getElementById('dropZone'),
    fileInput: document.getElementById('fileInput'),
    preview: document.getElementById('preview'),
    previewImage: document.getElementById('previewImage'),
    fileName: document.getElementById('fileName'),
    fileMeta: document.getElementById('fileMeta'),
    removeBtn: document.getElementById('removeBtn'),
    uploadBtn: document.getElementById('uploadBtn'),
    btnText: document.getElementById('btnText'),
    btnSpinner: document.getElementById('btnSpinner'),
    errorMsg: document.getElementById('errorMsg'),
    statusMsg: document.getElementById('statusMsg'),
    soundToggle: document.getElementById('soundToggle'),
    trackSelect: document.getElementById('trackSelect'),
    bgAudio: document.getElementById('bgAudio'),
    effectSelect: document.getElementById('effectSelect'),
    effectDeck: document.getElementById('effectDeck'),
    effectPreviewName: document.getElementById('effectPreviewName')
  };

  const state = {
    file: null,
    previewUrl: null,
    uploading: false,
    controller: null,
    selectionToken: 0
  };

  let dragDepth = 0;

  /* ---------------------------------------------------------------------- */
  /* Boot                                                                   */
  /* ---------------------------------------------------------------------- */

  function init() {
    if (!els.workspace || !els.dropZone || !els.fileInput || !els.uploadBtn) {
      return;
    }

    els.dropZone.addEventListener('click', openFilePicker);
    els.fileInput.addEventListener('change', onFileChange);
    els.removeBtn.addEventListener('click', onRemoveClick);
    els.uploadBtn.addEventListener('click', submitUpload);
    if (els.newImageBtn) els.newImageBtn.addEventListener('click', resetFlow);
    if (els.shareBtn) els.shareBtn.addEventListener('click', shareResult);
    if (els.reswapBtn) els.reswapBtn.addEventListener('click', reswapWithOtherEffect);

    els.dropZone.addEventListener('dragenter', onDragEnter);
    els.dropZone.addEventListener('dragover', onDragOver);
    els.dropZone.addEventListener('dragleave', onDragLeave);
    els.dropZone.addEventListener('drop', onDrop);
    els.dropZone.addEventListener('dragend', clearDragState);

    document.addEventListener('dragover', preventPageDrop);
    document.addEventListener('drop', preventPageDrop);

    if (els.resultImage) {
      els.resultImage.addEventListener('load', onResultLoad);
      els.resultImage.addEventListener('error', onResultError);
    }

    if (els.compareSlider) {
      els.compareSlider.addEventListener('input', () => {
        setCompare(els.compareSlider.value);
      });
      els.compareSlider.addEventListener('change', () => {
        setCompare(els.compareSlider.value);
      });
    }

    window.addEventListener('pagehide', onPageHide);

    initSound();
    initEffectDeck();
    updateReswapLabel();
  }

  /* ---------------------------------------------------------------------- */
  /* File selection                                                         */
  /* ---------------------------------------------------------------------- */

  function openFilePicker() {
    if (!state.uploading) {
      els.fileInput.click();
    }
  }

  function onFileChange() {
    const file = els.fileInput.files && els.fileInput.files[0];
    // Reset immediately so choosing the same file again still fires "change".
    els.fileInput.value = '';
    if (file) {
      selectFile(file);
    }
  }

  function isHeicFile(file) {
    return HEIC_TYPES.has(file.type) || HEIC_EXTENSION.test(file.name || '');
  }

  function isAcceptedFile(file) {
    return ALLOWED_TYPES.has(file.type) || isHeicFile(file);
  }

  async function selectFile(file) {
    state.selectionToken += 1;
    const token = state.selectionToken;
    const problem = validateFile(file);
    if (problem) {
      showFileError(problem);
      return;
    }

    clearError();
    if (!isHeicFile(file)) {
      setPreview(file);
      return;
    }

    setStatus('Preparing HEIC photo...');
    try {
      const prepared = await convertHeicToJpeg(file);
      if (token !== state.selectionToken) {
        return;
      }
      if (prepared.size > MAX_BYTES) {
        setStatus('');
        showFileError('That photo is still over 10 MB after conversion. Try a smaller one.');
        return;
      }
      setPreview(prepared);
    } catch (error) {
      if (token !== state.selectionToken) {
        return;
      }
      setStatus('');
      showFileError('This HEIC photo could not be read here. Choose a JPEG, PNG, or WebP image, or take a screenshot of it.');
    }
  }

  function convertHeicToJpeg(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        try {
          const width = image.naturalWidth || image.width;
          const height = image.naturalHeight || image.height;
          if (!width || !height) {
            reject(new Error('Empty image'));
            return;
          }
          const scale = Math.min(1, MAX_CONVERT_SIDE / Math.max(width, height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const context = canvas.getContext('2d');
          if (!context) {
            reject(new Error('Canvas unavailable'));
            return;
          }
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            if (!blob) {
              reject(new Error('Conversion failed'));
              return;
            }
            const name = (file.name || 'photo').replace(HEIC_EXTENSION, '') + '.jpg';
            resolve(new File([blob], name, { type: 'image/jpeg' }));
          }, 'image/jpeg', 0.92);
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Cannot decode HEIC'));
      };
      image.src = url;
    });
  }

  function validateFile(file) {
    if (!file) {
      return 'No file selected. Choose a photo to continue.';
    }

    if (!isAcceptedFile(file)) {
      return 'That file type is not supported. Choose a JPEG, PNG, WebP, or HEIC image.';
    }

    if (file.size === 0) {
      return 'That file looks empty. Choose another photo.';
    }

    if (file.size > MAX_BYTES) {
      return 'That photo is ' + formatBytes(file.size) + '. The limit is 10 MB, so try a smaller one.';
    }

    return '';
  }

  function setPreview(file) {
    revokePreviewUrl();

    state.file = file;
    state.previewUrl = URL.createObjectURL(file);

    els.previewImage.src = state.previewUrl;
    els.previewImage.alt = 'Preview of ' + file.name;
    els.fileName.textContent = file.name;
    els.fileName.title = file.name;
    els.fileMeta.textContent = formatBytes(file.size) + ' \u00b7 ' + formatType(file);
    els.dropZone.hidden = true;
    els.preview.hidden = false;
    els.uploadBtn.disabled = false;
    els.removeBtn.disabled = false;
    els.statusMsg.textContent = '';
  }

  function onRemoveClick() {
    if (state.uploading) {
      return;
    }
    clearSelection(true);
    clearError();
    els.statusMsg.textContent = '';
  }

  function clearSelection(moveFocus) {
    state.selectionToken += 1;
    revokePreviewUrl();
    state.file = null;

    els.fileInput.value = '';
    els.preview.hidden = true;
    els.previewImage.removeAttribute('src');
    els.previewImage.alt = '';
    els.fileName.textContent = '';
    els.fileName.removeAttribute('title');
    els.fileMeta.textContent = '';
    els.dropZone.hidden = false;
    els.uploadBtn.disabled = true;
    els.removeBtn.disabled = true;

    if (moveFocus) {
      els.dropZone.focus();
    }
  }

  function revokePreviewUrl() {
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = null;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Drag & drop                                                            */
  /* ---------------------------------------------------------------------- */

  function hasFiles(event) {
    const transfer = event.dataTransfer;
    if (!transfer) {
      return false;
    }
    return Array.prototype.indexOf.call(transfer.types || [], 'Files') !== -1;
  }

  function onDragEnter(event) {
    if (!hasFiles(event) || state.uploading) {
      return;
    }
    event.preventDefault();
    dragDepth += 1;
    els.dropZone.classList.add('is-dragging');
  }

  function onDragOver(event) {
    if (!hasFiles(event) || state.uploading) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  }

  function onDragLeave(event) {
    if (!hasFiles(event)) {
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      els.dropZone.classList.remove('is-dragging');
    }
  }

  function onDrop(event) {
    if (!hasFiles(event)) {
      return;
    }
    event.preventDefault();
    clearDragState();

    if (state.uploading) {
      return;
    }

    const files = event.dataTransfer && event.dataTransfer.files;
    if (files && files.length > 0) {
      selectFile(files[0]);
    }
  }

  function clearDragState() {
    dragDepth = 0;
    els.dropZone.classList.remove('is-dragging');
  }

  function preventPageDrop(event) {
    if (hasFiles(event)) {
      event.preventDefault();
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Upload                                                                 */
  /* ---------------------------------------------------------------------- */

  async function submitUpload() {
    if (state.uploading || !state.file) {
      return;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, UPLOAD_TIMEOUT_MS);

    state.controller = controller;
    clearError();
    const effect = getEffect();
    setUploading(true);
    setStatus(effect === 'beast' ? 'MrBeastifying your photo. This can take a few seconds.' : effect === 'tamames' ? 'Tamamesifying your photo. This can take a few seconds.' : effect === 'speed' ? 'Speedifying your photo. This can take a few seconds.' : effect === 'willyrex' ? 'Willyrexifying your photo. This can take a few seconds.' : effect === 'netanyahu' ? 'Netanyahuifying your photo. This can take a few seconds.' : effect === 'vegeta777' ? 'Vegeta777ifying your photo. This can take a few seconds.' : effect === 'vinicius' ? 'Viniciusifying your photo. This can take a few seconds.' : effect === 'yamal' ? 'Yamalifying your photo. This can take a few seconds.' : effect === 'rosalia' ? 'Rosalía-fying your photo. This can take a few seconds.' : effect === 'elonmusk' ? 'Elon Muskifying your photo. This can take a few seconds.' : effect === 'rubius' ? 'Rubiusifying your photo. This can take a few seconds.' : effect === 'listo' ? 'Listo-fying your photo. This can take a few seconds.' : 'Swapping faces. This can take a few seconds.');

    try {
      const formData = new FormData();
      formData.append('image', state.file, state.file.name);
      if (els.effectSelect) {
        formData.append('effect', effect);
      }

      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });

      const payload = await readJson(response);

      if (!response.ok || !payload || payload.success !== true) {
        throw new Error(serverMessage(payload, response.status));
      }

      if (typeof payload.outputPath !== 'string' || !OUTPUT_PATH_PATTERN.test(payload.outputPath)) {
        throw new Error('The server returned an unexpected response. Please try again.');
      }

      showResult(payload.outputPath, payload.originalName, effect);
      setStatus(effect === 'beast' ? 'Done. Your mrbeastified photo is ready.' : effect === 'tamames' ? 'Done. Your tamamesified photo is ready.' : effect === 'speed' ? 'Done. Your speedified photo is ready.' : effect === 'willyrex' ? 'Done. Your willyrexified photo is ready.' : effect === 'netanyahu' ? 'Done. Your netanyahuified photo is ready.' : effect === 'vegeta777' ? 'Done. Your vegeta777ified photo is ready.' : effect === 'vinicius' ? 'Done. Your viniciusified photo is ready.' : effect === 'yamal' ? 'Done. Your yamalified photo is ready.' : effect === 'rosalia' ? 'Done. Your rosalía-fied photo is ready.' : effect === 'elonmusk' ? 'Done. Your elonmuskified photo is ready.' : effect === 'rubius' ? 'Done. Your rubiusified photo is ready.' : effect === 'listo' ? 'Done. Your listoified photo is ready.' : 'Done. Your photo is ready.');
    } catch (error) {
      setStatus('');
      showError(describeError(error, timedOut));
      console.error('Upload failed:', error);
    } finally {
      window.clearTimeout(timer);
      state.controller = null;
      setUploading(false);
    }
  }

  function reswapWithOtherEffect() {
    if (state.uploading || !state.file || !els.effectSelect) {
      return;
    }
    const current = getEffect();
    els.effectSelect.value = current === 'kirk' ? 'beast' : 'kirk';
    updateReswapLabel();
    submitUpload();
  }

  async function shareResult() {
    if (!els.downloadBtn) {
      return;
    }
    const url = els.downloadBtn.href;
    if (!url || url === '#') {
      return;
    }
    const title = 'Facemix';
    const text = 'I just facemixed this photo!';
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        setStatus('Link copied to clipboard.');
        return;
      }
    } catch (error) {
      // Ignore share cancellation/errors.
    }
    setStatus('Share this link: ' + url);
  }

  function serverMessage(payload, status) {
    if (payload && typeof payload.error === 'string' && payload.error.trim()) {
      return getHumanError(payload.error.trim());
    }
    return 'The server returned an error (' + status + '). Please try again.';
  }

  function describeError(error, timedOut) {
    if (timedOut) {
      return 'The upload timed out after 45 seconds. Please try again.';
    }
    if (error && error.name === 'AbortError') {
      return 'The upload was cancelled. Please try again.';
    }
    if (error instanceof TypeError) {
      return 'Could not reach the server. Check your connection and try again.';
    }
    if (error && typeof error.message === 'string' && error.message.trim()) {
      return getHumanError(error.message);
    }
    return 'Something went wrong. Please try again.';
  }

  async function readJson(response) {
    try {
      const text = await response.text();
      if (!text) {
        return null;
      }
      return JSON.parse(text);
    } catch (error) {
      return null; // Non-JSON error pages are handled with a status fallback.
    }
  }

  function getEffect() {
    if (!els.effectSelect) {
      return 'kirk';
    }
    return normalizeEffect(els.effectSelect.value);
  }

  function normalizeEffect(value) {
    return EFFECTS.includes(value) ? value : 'kirk';
  }

  function effectLabel(effect) {
    if (effect === 'beast') return 'MrBeast';
    if (effect === 'tamames') return 'Tamames';
    if (effect === 'speed') return 'Speed';
    if (effect === 'willyrex') return 'Willyrex';
    if (effect === 'netanyahu') return 'Netanyahu';
    if (effect === 'vegeta777') return 'Vegeta777';
    if (effect === 'vinicius') return 'Vinicius';
    if (effect === 'yamal') return 'Lamine Yamal';
    if (effect === 'rosalia') return 'Rosalía';
    if (effect === 'elonmusk') return 'Elon Musk';
    if (effect === 'rubius') return 'El Rubius';
    if (effect === 'listo') return 'Listo';
    return 'Kirk';
  }

  function initEffectDeck() {
    if (!els.effectDeck || !els.effectSelect) {
      return;
    }

    const cards = els.effectDeck.querySelectorAll('[data-effect]');
    cards.forEach((card) => {
      card.addEventListener('click', () => {
        if (state.uploading) {
          return;
        }
        const effect = card.getAttribute('data-effect');
        if (!effect) {
          return;
        }
        els.effectSelect.value = effect;
        els.effectSelect.dispatchEvent(new Event('change'));
        syncEffectDeck();
      });
    });
  }

  function syncEffectDeck() {
    if (!els.effectDeck || !els.effectSelect) {
      return;
    }

    const selected = getEffect();
    els.effectDeck.querySelectorAll('[data-effect]').forEach((card) => {
      const isSelected = card.getAttribute('data-effect') === selected;
      card.classList.toggle('is-active', isSelected);
      card.setAttribute('aria-pressed', String(isSelected));
    });

    const activeCard = els.effectDeck.querySelector('[data-effect="' + selected + '"]');
    if (
      activeCard &&
      els.effectDeck.scrollWidth > els.effectDeck.clientWidth + 1
    ) {
      const deckRect = els.effectDeck.getBoundingClientRect();
      const cardRect = activeCard.getBoundingClientRect();
      if (cardRect.left < deckRect.left || cardRect.right > deckRect.right) {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        els.effectDeck.scrollTo({
          left:
            cardRect.left -
            deckRect.left +
            els.effectDeck.scrollLeft -
            8,
          behavior: reduced ? 'auto' : 'smooth'
        });
      }
    }
  }

  function updateReswapLabel() {
    const effect = getEffect();
    if (els.reswapLabel && els.effectSelect) {
      if (effect === 'beast') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'tamames') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'speed') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'willyrex') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'netanyahu') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'vegeta777') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'vinicius') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'yamal') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'rosalia') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'elonmusk') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'rubius') els.reswapLabel.textContent = 'Kirk';
      else if (effect === 'listo') els.reswapLabel.textContent = 'Kirk';
      else els.reswapLabel.textContent = 'MrBeast';
    }
    if (els.effectPreviewName) {
      els.effectPreviewName.textContent = effectLabel(effect);
    }
    syncEffectDeck();
  }

  if (els.effectSelect) {
    els.effectSelect.addEventListener('change', updateReswapLabel);
  }

  function setUploading(isUploading) {
    state.uploading = isUploading;
    const effect = getEffect();

    if (els.uploadPanel) {
      if (isUploading) {
        els.uploadPanel.setAttribute('aria-busy', 'true');
      } else {
        els.uploadPanel.removeAttribute('aria-busy');
      }
    }

    if (els.effectSelect) {
      els.effectSelect.disabled = isUploading;
    }
    if (els.effectDeck) {
      els.effectDeck.querySelectorAll('[data-effect]').forEach((card) => {
        card.disabled = isUploading;
      });
    }
    if (els.uploadBtn) {
      els.uploadBtn.disabled = isUploading || !state.file;
    }
    if (els.removeBtn) {
      els.removeBtn.disabled = isUploading;
    }
    if (els.reswapBtn) {
      els.reswapBtn.disabled = isUploading || !state.file;
    }
    if (els.btnSpinner) {
      els.btnSpinner.hidden = !isUploading;
    }
    if (els.btnText) {
      let text;
      if (isUploading) {
        text = effect === 'beast' ? 'MrBeastifying\u2026' : effect === 'tamames' ? 'Tamamesifying\u2026' : effect === 'speed' ? 'Speedifying\u2026' : effect === 'willyrex' ? 'Willyrexifying\u2026' : effect === 'netanyahu' ? 'Netanyahuifying\u2026' : effect === 'vegeta777' ? 'Vegeta777ifying\u2026' : effect === 'vinicius' ? 'Viniciusifying\u2026' : effect === 'yamal' ? 'Yamalifying\u2026' : effect === 'rosalia' ? 'Rosalía-fying\u2026' : effect === 'elonmusk' ? 'Elon Muskifying\u2026' : effect === 'rubius' ? 'Rubiusifying\u2026' : effect === 'listo' ? 'Listo-fying\u2026' : 'Swapping\u2026';
      } else {
        text = effect === 'beast' ? 'MrBeastify me' : effect === 'tamames' ? 'Tamamesify me' : effect === 'speed' ? 'Speedify me' : effect === 'willyrex' ? 'Willyrexify me' : effect === 'netanyahu' ? 'Netanyahuify me' : effect === 'vegeta777' ? 'Vegeta777ify me' : effect === 'vinicius' ? 'Viniciusify me' : effect === 'yamal' ? 'Yamalify me' : effect === 'rosalia' ? 'Rosalía-fy me' : effect === 'elonmusk' ? 'Elon Muskify me' : effect === 'rubius' ? 'Rubiusify me' : effect === 'listo' ? 'Listo-fy me' : 'Swap faces';
      }
      els.btnText.textContent = text;
    }
  }

  function showResult(outputPath, originalName, effect) {
    const selectedEffect = els.effectSelect ? getEffect() : normalizeEffect(effect);
    const selectedLabel = effectLabel(selectedEffect);
    updateReswapLabel();

    // Keep the comparison available after a bfcache restore even if the preview
    // URL was revoked while only the selected file was remembered.
    if (!state.previewUrl && state.file) {
      state.previewUrl = URL.createObjectURL(state.file);
    }
    const hasOriginal = Boolean(state.previewUrl);

    if (els.resultImage) {
      els.resultImage.src = outputPath;
      els.resultImage.alt = 'Your photo with every face replaced by ' + selectedLabel;
    }
    if (els.downloadBtn) {
      els.downloadBtn.href = outputPath;
      els.downloadBtn.download = buildDownloadName(originalName);
    }
    if (els.resultFrame) {
      els.resultFrame.setAttribute('aria-label', 'Before and after comparison with ' + selectedLabel);
      els.resultFrame.classList.add('is-loading');
    }

    if (els.originalImage) {
      if (hasOriginal) {
        els.originalImage.src = state.previewUrl;
      } else {
        els.originalImage.removeAttribute('src');
      }
    }

    if (els.resultFrame) {
      els.resultFrame.classList.toggle('no-compare', !hasOriginal);
    }
    if (els.compareCaption) els.compareCaption.hidden = !hasOriginal;
    if (els.compareHint) els.compareHint.hidden = !hasOriginal;
    if (hasOriginal) setCompare(50);

    if (els.uploadPanel) {
      els.uploadPanel.hidden = true;
    }
    if (els.resultSection) {
      els.resultSection.hidden = false;
    }
    if (els.layout) {
      els.layout.classList.add('has-result');
    }

    if (els.resultImage && els.resultImage.complete && els.resultImage.naturalWidth > 0) {
      onResultLoad();
    }

    if (els.resultTitle) {
      els.resultTitle.focus();
    }
  }

  function setCompare(rawValue) {
    if (!els.resultFrame || !els.compareSlider) {
      return;
    }

    const parsed = Number(rawValue);
    const value = Number.isFinite(parsed)
      ? Math.min(100, Math.max(0, parsed))
      : 50;

    els.resultFrame.style.setProperty('--pos', value + '%');
    els.compareSlider.value = String(value);
    els.compareSlider.setAttribute(
      'aria-valuetext',
      value + '% of the original photo visible'
    );
  }

  function onResultLoad() {
    els.resultFrame.classList.remove('is-loading');
  }

  function onResultError() {
    if (els.resultSection.hidden) {
      return;
    }
    els.resultFrame.classList.remove('is-loading');
    setStatus('');
    showError('The result image could not be loaded. Please try again.');
  }

  function buildDownloadName(originalName) {
    const raw = typeof originalName === 'string' ? originalName : '';
    const stem = raw
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 48);
    return 'facemix-' + (stem || 'photo') + '.jpg';
  }

  /* ---------------------------------------------------------------------- */
  /* Reset                                                                  */
  /* ---------------------------------------------------------------------- */

  function resetFlow() {
    setUploading(false);
    clearSelection(false);
    clearError();
    setStatus('');

    // Hide the result surface before removing image sources. Otherwise the
    // browser can emit an error event that the result error handler cannot
    // distinguish from a failed upload.
    if (els.resultSection) {
      els.resultSection.hidden = true;
    }
    if (els.uploadPanel) {
      els.uploadPanel.hidden = false;
    }
    if (els.layout) {
      els.layout.classList.remove('has-result');
    }

    if (els.resultImage) {
      els.resultImage.removeAttribute('src');
      els.resultImage.alt = '';
    }
    if (els.resultFrame) {
      els.resultFrame.classList.remove('is-loading');
      els.resultFrame.classList.remove('no-compare');
      els.resultFrame.style.removeProperty('--pos');
    }
    if (els.originalImage) els.originalImage.removeAttribute('src');
    if (els.compareCaption) els.compareCaption.hidden = false;
    if (els.compareHint) els.compareHint.hidden = false;
    if (els.compareSlider) {
      els.compareSlider.value = '50';
      els.compareSlider.setAttribute(
        'aria-valuetext',
        '50% of the original photo visible'
      );
    }
    if (els.downloadBtn) {
      els.downloadBtn.removeAttribute('href');
      els.downloadBtn.download = 'facemix.jpg';
    }

    if (els.resultTitle) {
      els.resultTitle.textContent = 'Meet the new you.';
    }
    if (els.resultImage) {
      els.resultImage.alt = 'Your photo with faces swapped';
    }

    updateReswapLabel();

    if (els.dropZone) {
      els.dropZone.focus();
    }
  }

  function onPageHide() {
    if (state.controller) {
      state.controller.abort();
    }
    // Keep the preview object URL alive while a result is on screen, or while a
    // source photo is still selected, so a restored (bfcache) page can render
    // the before/after comparison.
    if (els.resultSection && !els.resultSection.hidden) {
      return;
    }
    if (state.file) {
      return;
    }
    revokePreviewUrl();
  }

  /* ---------------------------------------------------------------------- */
  /* Feedback                                                               */
  /* ---------------------------------------------------------------------- */

  function showError(message) {
    els.errorMsg.textContent = message;
    els.errorMsg.hidden = false;
  }

  function showFileError(message) {
    showError(message);
    els.dropZone.setAttribute('aria-invalid', 'true');
    els.dropZone.setAttribute('aria-describedby', 'dropHint errorMsg');
  }

  function clearError() {
    els.errorMsg.textContent = '';
    els.errorMsg.hidden = true;
    els.dropZone.removeAttribute('aria-invalid');
    els.dropZone.setAttribute('aria-describedby', 'dropHint');
  }

  function setStatus(message) {
    els.statusMsg.textContent = message;
  }

  /* ---------------------------------------------------------------------- */
  /* Background music                                                       */
  /* ---------------------------------------------------------------------- */

  function initSound() {
    const audio = els.bgAudio;
    const button = els.soundToggle;
    const select = els.trackSelect;

    if (!audio || !button) {
      return;
    }

    let userToggled = false;
    audio.volume = 0.25;

    function trackName() {
      if (!select || select.selectedIndex < 0) {
        return 'background music';
      }
      return select.options[select.selectedIndex].text.trim() || 'background music';
    }

    function sync() {
      const audible = !audio.paused && !audio.muted;
      const name = trackName();
      const label = audible ? `Pause ${name}` : `Play ${name}`;
      button.setAttribute('aria-pressed', String(audible));
      button.setAttribute('aria-label', label);
      button.title = label;
    }

    function tryPlay() {
      try {
        const attempt = audio.play();
        if (attempt && typeof attempt.catch === 'function') {
          attempt.catch(sync);
        }
      } catch (error) {
        sync();
      }
    }

    button.addEventListener('click', () => {
      userToggled = true;

      if (audio.paused) {
        audio.muted = false;
        tryPlay();
      } else {
        audio.muted = !audio.muted;
      }

      sync();
    });

    if (select) {
      select.addEventListener('change', () => {
        if (!select.value) {
          return;
        }
        userToggled = true;
        audio.muted = false;
        audio.src = select.value;
        tryPlay();
        sync();
      });
    }

    ['play', 'pause', 'volumechange'].forEach((name) => {
      audio.addEventListener(name, sync);
    });

    function attemptAutoplay() {
      const connection = navigator.connection;
      if (userToggled || document.visibilityState !== 'visible') {
        return;
      }
      if (connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || ''))) {
        return;
      }
      tryPlay();
    }

    if (document.readyState === 'complete') {
      attemptAutoplay();
    } else {
      window.addEventListener('load', attemptAutoplay, { once: true });
    }

    sync();
  }

  function getHumanError(message) {
    if (!message) {
      return '';
    }
    if (/no faces detected/i.test(message)) {
      return 'No faces found in this photo. Try another one with clearer faces.';
    }
    return message;
  }

  /* ---------------------------------------------------------------------- */
  /* Formatting                                                             */
  /* ---------------------------------------------------------------------- */

  function formatBytes(bytes) {
    if (bytes < 1024) {
      return bytes + ' B';
    }
    const kilobytes = bytes / 1024;
    if (kilobytes < 1024) {
      return (kilobytes < 10 ? kilobytes.toFixed(1) : String(Math.round(kilobytes))) + ' KB';
    }
    return (kilobytes / 1024).toFixed(1) + ' MB';
  }

  function formatType(file) {
    const subtype = file.type.split('/')[1] || '';
    if (!subtype) {
      return 'Image';
    }
    return subtype === 'jpeg' ? 'JPEG' : subtype.toUpperCase();
  }

  /* ---------------------------------------------------------------------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
