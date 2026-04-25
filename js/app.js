class App {
  constructor() {
    this.analyzer        = new AudioAnalyzer(4096);
    this.visualizer      = new Visualizer(document.getElementById('spectrum-canvas'), this.analyzer);
    this.suggestionEngine = new SuggestionEngine();

    this.isRunning   = false;
    this.animFrame   = null;
    this.frameCount  = 0;

    // Peak-hold state
    this.peakHoldDb    = -90;
    this.peakHoldFrames = 0;
    this.PEAK_HOLD_FRAMES = 60; // ~2 sec at 30fps

    this._bindElements();
    this._bindEvents();
    this.visualizer.drawIdle();
  }

  _bindElements() {
    this.el = {
      startBtn:       document.getElementById('start-btn'),
      btnIcon:        document.getElementById('btn-icon'),
      btnLabel:       document.getElementById('btn-label'),
      statusDot:      document.getElementById('status-dot'),
      statusText:     document.getElementById('status-text'),
      levelBar:       document.getElementById('level-bar'),
      peakHold:       document.getElementById('peak-hold'),
      levelDb:        document.getElementById('level-db'),
      suggestionsList: document.getElementById('suggestions-list'),
      historyList:    document.getElementById('history-list'),
      exportBtn:      document.getElementById('export-btn'),
      metricRms:      document.getElementById('metric-rms'),
      metricPeak:     document.getElementById('metric-peak'),
      metricDr:       document.getElementById('metric-dr'),
      metricPresence: document.getElementById('metric-presence'),
      metricBrightness: document.getElementById('metric-brightness'),
      metricWarmth:   document.getElementById('metric-warmth'),
    };

    this.bandEls = {
      subbass: document.getElementById('band-subbass'),
      bass:    document.getElementById('band-bass'),
      lowMid:  document.getElementById('band-lowmid'),
      mid:     document.getElementById('band-mid'),
      highMid: document.getElementById('band-highmid'),
      high:    document.getElementById('band-high'),
    };
  }

  _bindEvents() {
    this.el.startBtn.addEventListener('click', () => this._toggle());
    this.el.exportBtn.addEventListener('click', () => this._export());
  }

  async _toggle() {
    this.isRunning ? this._stop() : await this._start();
  }

  async _start() {
    this.el.startBtn.disabled = true;
    this.el.btnLabel.textContent = 'Iniciando…';

    try {
      await this.analyzer.start();
    } catch (err) {
      this.el.startBtn.disabled = false;
      this.el.btnLabel.textContent = 'Iniciar análisis';
      this._showError(err);
      return;
    }

    this.suggestionEngine.reset();
    this.isRunning = true;
    this.frameCount = 0;

    this.el.startBtn.disabled = false;
    this.el.startBtn.classList.add('running');
    this.el.btnIcon.textContent = '■';
    this.el.btnLabel.textContent = 'Detener';
    this.el.statusDot.classList.add('active');
    this.el.statusText.textContent = 'Analizando';

    this._loop();
  }

  _stop() {
    this.analyzer.stop();
    this.isRunning = false;
    cancelAnimationFrame(this.animFrame);

    this.el.startBtn.classList.remove('running');
    this.el.btnIcon.textContent = '▶';
    this.el.btnLabel.textContent = 'Iniciar análisis';
    this.el.statusDot.classList.remove('active');
    this.el.statusText.textContent = 'Inactivo';

    this.el.levelBar.style.width = '0%';
    this.el.levelDb.textContent = '-- dB';
    this.visualizer.drawIdle();
  }

  _loop() {
    this.analyzer.update();

    const bands = this.analyzer.getAllBands();
    const rms   = this.analyzer.getRMS();
    const peak  = this.analyzer.getPeak();

    // Feed suggestion engine every frame
    this.suggestionEngine.update(bands, rms, peak);

    // Determine most critical band to highlight on spectrum
    let suggestions = [];
    if (this.frameCount % 45 === 0) {
      suggestions = this.suggestionEngine.getSuggestions();
      this._renderSuggestions(suggestions);
      this._renderHistory();
    } else {
      // Re-use last known suggestions for band highlighting
      suggestions = this._lastSuggestions || [];
    }
    if (this.frameCount % 45 === 0) this._lastSuggestions = suggestions;

    const problemBand = this._getProblemBand(suggestions);
    this.visualizer.drawSpectrum(problemBand);

    this._updateLevelBar(rms, peak);
    this._updateBandMeters(bands, suggestions);
    this._updateMetrics(bands, rms, peak);

    this.frameCount++;
    this.animFrame = requestAnimationFrame(() => this._loop());
  }

  _getProblemBand(suggestions) {
    // Return the band of the highest-severity suggestion that has one
    for (const sev of ['critical', 'warning']) {
      const s = suggestions.find(x => x.severity === sev && x.band);
      if (s) return s.band;
    }
    return null;
  }

  _updateLevelBar(rms, peak) {
    const pct = Math.max(0, Math.min(100, (rms + 70) / 70 * 100));
    this.el.levelBar.style.width = pct + '%';
    this.el.levelDb.textContent = rms > -90 ? `${rms.toFixed(1)} dB` : '-- dB';

    // Peak-hold logic
    if (peak > this.peakHoldDb) {
      this.peakHoldDb = peak;
      this.peakHoldFrames = this.PEAK_HOLD_FRAMES;
    } else if (this.peakHoldFrames > 0) {
      this.peakHoldFrames--;
    } else {
      this.peakHoldDb = Math.max(-90, this.peakHoldDb - 0.5);
    }

    const holdPct = Math.max(0, Math.min(100, (this.peakHoldDb + 70) / 70 * 100));
    if (holdPct > 2) {
      this.el.peakHold.style.left  = holdPct + '%';
      this.el.peakHold.style.opacity = '0.9';
    } else {
      this.el.peakHold.style.opacity = '0';
    }
  }

  _updateBandMeters(bands, suggestions) {
    const problemBands = new Set(suggestions.filter(s => s.band).map(s => s.band));
    const warnBands    = new Set(
      suggestions.filter(s => s.severity === 'warning' && s.band).map(s => s.band)
    );

    for (const [name, el] of Object.entries(this.bandEls)) {
      const db   = bands[name] ?? -90;
      const fill = el.querySelector('.band-fill');
      const dbEl = el.querySelector('.band-db');

      const pct = Math.max(0, Math.min(100, (db + 70) / 70 * 100));
      fill.style.height = pct + '%';
      dbEl.textContent = db > -90 ? db.toFixed(0) : '--';

      el.classList.remove('warn', 'alert');
      if (problemBands.has(name)) el.classList.add('alert');
      else if (warnBands.has(name) || pct > 80) el.classList.add('warn');
    }
  }

  _updateMetrics(bands, rms, peak) {
    const crest      = peak - rms;
    const presence   = bands.highMid - bands.mid;
    const brightness = bands.high    - bands.mid;
    const warmth     = (bands.bass + bands.lowMid) / 2 - bands.mid;

    const fmt = (v, unit = ' dB') =>
      v > -80 && v < 80 ? (v >= 0 ? '+' : '') + v.toFixed(1) + unit : '--';

    this.el.metricRms.textContent       = rms  > -90 ? rms.toFixed(1)  + ' dB' : '--';
    this.el.metricPeak.textContent      = peak > -90 ? peak.toFixed(1) + ' dB' : '--';
    this.el.metricDr.textContent        = crest < 90 ? crest.toFixed(1) + ' dB' : '--';
    this.el.metricPresence.textContent  = fmt(presence);
    this.el.metricBrightness.textContent = fmt(brightness);
    this.el.metricWarmth.textContent    = fmt(warmth);

    // Color-code dynamic range metric
    const drEl = this.el.metricDr;
    drEl.style.color = crest < 8 ? 'var(--red)' : crest < 12 ? 'var(--yellow)' : 'var(--text)';
    const presEl = this.el.metricPresence;
    presEl.style.color = presence > 6 ? 'var(--red)' : presence > 3 ? 'var(--yellow)' : 'var(--text)';
  }

  _renderSuggestions(suggestions) {
    if (suggestions.length === 0) {
      this.el.suggestionsList.innerHTML =
        '<div class="suggestion info"><span class="sug-icon">🎙️</span>' +
        '<div class="sug-body"><strong>Escuchando…</strong>' +
        '<span class="sug-action">Esperando suficiente señal de audio.</span></div></div>';
      return;
    }

    this.el.suggestionsList.innerHTML = suggestions.map(s => `
      <div class="suggestion ${s.severity}">
        <span class="sug-icon">${s.icon}</span>
        <div class="sug-body">
          <strong>${s.title}</strong>
          <span class="sug-action">${s.action}</span>
        </div>
      </div>`).join('');
  }

  _renderHistory() {
    const entries = this.suggestionEngine.getLogEntries();
    if (entries.length === 0) return;

    // Show most recent entries at top, max 20 visible
    const visible = entries.slice(-20).reverse();
    const pad = n => String(n).padStart(2, '0');
    const fmt = ts => {
      const d = new Date(ts);
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    };

    this.el.historyList.innerHTML = visible.map(e => `
      <div class="history-entry ${e.severity}">
        <span class="history-time">${fmt(e.time)}</span>
        <span class="history-title">${e.title}</span>
      </div>`).join('');
  }

  async _export() {
    const text = this.suggestionEngine.getExportText();

    const btn = this.el.exportBtn;
    const original = btn.textContent;

    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = '¡Copiado!';
    } catch {
      // Fallback for browsers that block clipboard API
      prompt('Copia el texto del reporte:', text);
      btn.textContent = '¡Listo!';
    }

    setTimeout(() => { btn.textContent = original; }, 2000);
  }

  _showError(err) {
    const msg = err.name === 'NotAllowedError'
      ? 'Permiso denegado. Permite el acceso al micrófono en la barra del navegador y vuelve a intentarlo.'
      : err.name === 'NotFoundError'
      ? 'No se encontró micrófono. Conecta uno e inténtalo de nuevo.'
      : `Error al acceder al micrófono: ${err.message}`;

    this.el.suggestionsList.innerHTML = `
      <div class="suggestion critical">
        <span class="sug-icon">❌</span>
        <div class="sug-body">
          <strong>Error de micrófono</strong>
          <span class="sug-action">${msg}</span>
        </div>
      </div>`;
  }
}

document.addEventListener('DOMContentLoaded', () => { window.app = new App(); });
