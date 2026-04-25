class SuggestionEngine {
  constructor() {
    // Rolling buffer of frames for smoothing (~3 sec at 30fps)
    this.buffer = [];
    this.MAX_BUFFER = 90;

    // Log of distinct suggestions for export (dedup within 60s windows)
    this.log = [];
    this.MAX_LOG = 200;
    this._lastLoggedAt = {}; // id → timestamp

    this.startTime = null;
  }

  update(bands, rms, peak) {
    if (!this.startTime) this.startTime = Date.now();
    this.buffer.push({ bands, rms, peak });
    if (this.buffer.length > this.MAX_BUFFER) this.buffer.shift();
  }

  // Exponential moving average over the buffer
  _smooth() {
    if (this.buffer.length === 0) return null;
    const α = 0.15;
    const keys = ['subbass', 'bass', 'lowMid', 'mid', 'highMid', 'high'];

    // Start from the oldest frame
    const s = {
      bands: Object.fromEntries(keys.map(k => [k, this.buffer[0].bands[k]])),
      rms: this.buffer[0].rms,
      peak: this.buffer[0].peak,
    };

    for (let i = 1; i < this.buffer.length; i++) {
      const f = this.buffer[i];
      for (const k of keys) s.bands[k] = α * f.bands[k] + (1 - α) * s.bands[k];
      s.rms  = α * f.rms  + (1 - α) * s.rms;
      s.peak = α * f.peak + (1 - α) * s.peak;
    }
    return s;
  }

  // Returns derived metrics object
  getMetrics() {
    const s = this._smooth();
    if (!s) return null;
    const { bands, rms, peak } = s;
    return {
      rms,
      peak,
      crestFactor:  peak - rms,
      presence:     bands.highMid - bands.mid,
      brightness:   bands.high    - bands.mid,
      warmth:       (bands.bass + bands.lowMid) / 2 - bands.mid,
      muddiness:    bands.lowMid  - bands.mid,
      thinness:     bands.mid     - bands.bass,
      bands,
    };
  }

  // Main public method — returns array of suggestion objects
  getSuggestions() {
    if (this.buffer.length < 10) return [];
    const m = this.getMetrics();
    if (!m) return [];

    const list = [];
    const guitarSat = m.presence > 6;

    if (m.peak > -3) {
      list.push({
        id: 'clip', severity: 'critical', icon: '🔴',
        title: 'Riesgo de clipping',
        action: `Pico en ${m.peak.toFixed(1)} dBFS. Baja el nivel master o el fader de guitarra de inmediato para evitar distorsión digital.`,
        band: null,
      });
    }

    if (guitarSat) {
      list.push({
        id: 'guitar_sat', severity: 'critical', icon: '🔴',
        title: 'Saturación de guitarra (2.5–6 kHz)',
        action: `La banda alta-media supera los medios en ${m.presence.toFixed(1)} dB. Recortar −4 a −6 dB alrededor de 3–4 kHz en el EQ del canal de guitarra, o reducir el drive/ganancia del amplificador.`,
        band: 'highMid',
      });
    } else if (m.presence > 3) {
      list.push({
        id: 'guitar_harsh', severity: 'warning', icon: '🟡',
        title: 'Alta presencia en guitarra',
        action: `Leve exceso en 2.5–6 kHz (+${m.presence.toFixed(1)} dB sobre medios). Considera reducir −2 dB en torno a 3 kHz.`,
        band: 'highMid',
      });
    }

    if (m.crestFactor < 8 && m.rms > -35) {
      list.push({
        id: 'backing_loud', severity: 'critical', icon: '🔴',
        title: 'Pista de fondo muy alta',
        action: `Rango dinámico muy bajo (${m.crestFactor.toFixed(1)} dB). Las pistas de backing están fuertemente comprimidas; si el nivel general es tan bajo significa que están compitiendo con los instrumentos en vivo. Baja el fader de la pista 6–10 dB.`,
        band: null,
      });
    } else if (m.crestFactor < 12 && m.rms > -35) {
      list.push({
        id: 'compressed', severity: 'warning', icon: '🟡',
        title: 'Mezcla sobre-comprimida',
        action: `Rango dinámico de ${m.crestFactor.toFixed(1)} dB (normal >12 dB). Reduce la compresión o el nivel de ganancia de entrada.`,
        band: null,
      });
    }

    if (guitarSat && m.bands.mid > -30 && m.bands.highMid > -30) {
      list.push({
        id: 'vocal_mask', severity: 'warning', icon: '🟡',
        title: 'Guitarra tapando la voz',
        action: 'Alta energía simultánea en zona vocal (1–4 kHz) y en guitarra. Recorta la guitarra en 1.5–3 kHz para abrir espacio a la voz.',
        band: 'mid',
      });
    }

    if (m.muddiness > 7) {
      list.push({
        id: 'muddy', severity: 'warning', icon: '🟡',
        title: 'Exceso de medios-bajos (barro)',
        action: `Exceso en 250–800 Hz (+${m.muddiness.toFixed(1)} dB sobre medios). Recorta −3 dB en torno a 300–500 Hz para ganar claridad.`,
        band: 'lowMid',
      });
    }

    if (m.thinness > 15 && m.bands.mid > -40) {
      list.push({
        id: 'thin', severity: 'info', icon: '🔵',
        title: 'Sonido delgado (faltan graves)',
        action: 'Los bajos están muy por debajo de los medios. Refuerza 80–150 Hz o sube el bajo en la mezcla.',
        band: 'bass',
      });
    }

    if (m.brightness > 10) {
      list.push({
        id: 'harsh_hi', severity: 'warning', icon: '🟡',
        title: 'Agudos excesivos',
        action: `Exceso en 6–20 kHz (+${m.brightness.toFixed(1)} dB). Puede causar fatiga auditiva. Recorta ligeramente en 8–12 kHz.`,
        band: 'high',
      });
    }

    if (list.length === 0 && m.rms > -50) {
      list.push({
        id: 'ok', severity: 'ok', icon: '✅',
        title: 'Balance espectral correcto',
        action: 'No se detectan problemas significativos en este momento.',
        band: null,
      });
    }

    this._logSuggestions(list);
    return list;
  }

  // Record new distinct suggestions to the export log
  _logSuggestions(suggestions) {
    const now = Date.now();
    const MIN_INTERVAL_MS = 60_000; // don't re-log same issue within 1 minute

    for (const s of suggestions) {
      if (s.id === 'ok') continue;
      const last = this._lastLoggedAt[s.id] || 0;
      if (now - last < MIN_INTERVAL_MS) continue;

      this._lastLoggedAt[s.id] = now;
      this.log.push({ time: now, severity: s.severity, title: s.title, action: s.action });
      if (this.log.length > this.MAX_LOG) this.log.shift();
    }
  }

  getLogEntries() {
    return [...this.log];
  }

  getExportText() {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const fmt = d => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

    let duration = '–';
    if (this.startTime) {
      const secs = Math.floor((Date.now() - this.startTime) / 1000);
      const m = Math.floor(secs / 60);
      const s = secs % 60;
      duration = m > 0 ? `${m}m ${pad(s)}s` : `${s}s`;
    }

    const header = [
      '=== Live Audio Analyzer — Reporte de mezcla ===',
      `Fecha: ${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${fmt(now)}`,
      `Duración del análisis: ${duration}`,
      '',
    ].join('\n');

    if (this.log.length === 0) {
      return header + 'No se registraron problemas durante esta sesión.\n';
    }

    const entries = this.log.map(e => {
      const t = new Date(e.time);
      const icon = e.severity === 'critical' ? '⚠️  CRITICAL' :
                   e.severity === 'warning'  ? '⚡ WARNING ' :
                                               'ℹ️  INFO    ';
      return `[${fmt(t)}] ${icon} — ${e.title}\n           ${e.action}`;
    }).join('\n\n');

    return header + entries + '\n';
  }

  reset() {
    this.buffer = [];
    this.log = [];
    this._lastLoggedAt = {};
    this.startTime = null;
  }
}
