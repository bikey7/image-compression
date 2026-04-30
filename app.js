/* ─────────────────────────────────────────────────
   SVD Compress — Frontend Logic
   ───────────────────────────────────────────────── */

const $ = id => document.getElementById(id);

// State
let state = {
  imgArray: null,
  maxK: 100,
  originalSize: 0,
  originalB64: null,
  fileName: '',
  dims: { w: 0, h: 0 },
};

// ── File selection & drag-drop ─────────────────────

const dropZone   = $('dropZone');
const fileInput  = $('fileInput');
const uploadBtn  = $('uploadBtn');

dropZone.addEventListener('click', (e) => {
  if (e.target === fileInput) return;
  fileInput.click();
});
fileInput.addEventListener('change', e => {
  if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
});

['dragover','dragenter'].forEach(ev => {
  dropZone.addEventListener(ev, e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
});
['dragleave','drop'].forEach(ev => {
  dropZone.addEventListener(ev, e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    if (ev === 'drop') handleFile(e.dataTransfer.files[0]);
  });
});
$('changeImg').addEventListener('click', () => {
  fileInput.value = '';
  $('uploadPreview').classList.add('hidden');
  dropZone.classList.remove('hidden');
  uploadBtn.disabled = true;
  $('controlsCard').classList.add('hidden');
  $('resultsSection').classList.add('hidden');
});

function handleFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  state.fileName = file.name;
  uploadBtn.disabled = false; // enable immediately

  const reader = new FileReader();
  reader.onload = ev => {
    const img = new Image();
    img.onload = () => {
      $('previewThumb').src = ev.target.result;
      $('previewName').textContent = file.name;
      $('previewDims').textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
      state.dims = { w: img.naturalWidth, h: img.naturalHeight };
      dropZone.classList.add('hidden');
      $('uploadPreview').classList.remove('hidden');
      uploadBtn.disabled = false;
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

// ── Upload / Analyse ───────────────────────────────

uploadBtn.addEventListener('click', async () => {
  const file = fileInput.files[0];
  if (!file) return;

  setLoading(true, 'Uploading and preparing image…');

  const form = new FormData();
  form.append('image', file);

  try {
    const res  = await fetch('/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    state.imgArray   = data.img_array;
    state.maxK       = data.max_k;
    state.originalSize = data.original_size;
    state.originalB64  = data.original_b64;

    // Init slider
    const slider = $('kSlider');
    slider.max   = state.maxK;
    slider.value = Math.round(state.maxK * 0.15);  // default 15%
    $('kMax').textContent = `k = ${state.maxK} (lossless)`;
    updateSliderDisplay();

    $('controlsCard').classList.remove('hidden');
    $('controlsCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  } catch (err) {
    alert('Upload failed: ' + err.message);
  } finally {
    setLoading(false);
  }
});

// ── Slider ─────────────────────────────────────────

const slider = $('kSlider');
slider.addEventListener('input', updateSliderDisplay);

function updateSliderDisplay() {
  const k   = parseInt(slider.value);
  const pct = ((k / state.maxK) * 100).toFixed(1);
  $('kDisplay').textContent = `k = ${k}`;

  // Active chip highlight
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
}

// Preset chips
document.querySelectorAll('.chip').forEach(chip => {
  chip.addEventListener('click', () => {
    const pct = parseInt(chip.dataset.pct);
    slider.value = Math.max(1, Math.round((pct / 100) * state.maxK));
    updateSliderDisplay();
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
  });
});

// ── Compress ───────────────────────────────────────

$('compressBtn').addEventListener('click', runCompression);

async function runCompression() {
  if (!state.imgArray) return;

  const k = parseInt(slider.value);
  setLoading(true, `Computing SVD with k = ${k} singular values…`);

  try {
    const res  = await fetch('/compress', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ img_array: state.imgArray, k }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    // Populate metrics
    $('metOriginal').textContent   = formatBytes(state.originalSize);
    $('metCompressed').textContent = formatBytes(data.compressed_size);
    $('metRatio').textContent      = data.compression_ratio + '×';
    $('metQuality').textContent    = data.quality_pct + '%';

    // Images
    $('originalImg').src   = `data:image/png;base64,${state.originalB64}`;
    $('compressedImg').src = `data:image/png;base64,${data.compressed_b64}`;
    $('kLabel').textContent = data.k;

    // Store for download
    window._lastCompressedB64 = data.compressed_b64;

    const results = $('resultsSection');
    results.classList.remove('hidden');
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });

  } catch (err) {
    alert('Compression failed: ' + err.message);
  } finally {
    setLoading(false);
  }
}

// ── Download ───────────────────────────────────────

$('downloadBtn').addEventListener('click', () => {
  if (!window._lastCompressedB64) return;
  const a = document.createElement('a');
  a.href     = `data:image/png;base64,${window._lastCompressedB64}`;
  const base = state.fileName.replace(/\.[^.]+$/, '');
  a.download = `${base}_svd_compressed.png`;
  a.click();
});

// ── Helpers ────────────────────────────────────────

function setLoading(on, msg = '') {
  $('loadingBar').classList.toggle('hidden', !on);
  $('loadingText').classList.toggle('hidden', !on);
  if (msg) $('loadingText').textContent = msg;
  $('uploadBtn').disabled    = on;
  $('compressBtn').disabled  = on;
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}
