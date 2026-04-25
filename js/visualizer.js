class Visualizer {
  constructor(canvas, analyzer) {
    this.canvas = canvas;
    this.analyzer = analyzer;
    this.W = 0;
    this.H = 0;
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.W = rect.width;
    this.H = rect.height;
    const ctx = this.canvas.getContext('2d');
    ctx.scale(dpr, dpr);
  }

  // Map frequency (Hz) → x position using logarithmic scale
  _freqX(hz) {
    const lo = Math.log10(20);
    const hi = Math.log10(20000);
    return ((Math.log10(Math.max(20, hz)) - lo) / (hi - lo)) * this.W;
  }

  drawIdle() {
    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.fillStyle = '#060610';
    ctx.fillRect(0, 0, this.W, this.H);
    this._drawGrid(ctx);
  }

  drawSpectrum(problemBand) {
    const { analyzer, W, H } = this;
    const fftData = analyzer.fftData;
    if (!fftData) { this.drawIdle(); return; }

    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    // Background
    ctx.fillStyle = '#060610';
    ctx.fillRect(0, 0, W, H);

    // Highlight problem band range
    const bandRanges = {
      subbass: [20, 60],
      bass:    [60, 250],
      lowMid:  [250, 800],
      mid:     [800, 2500],
      highMid: [2500, 6000],
      high:    [6000, 20000],
    };
    if (problemBand && bandRanges[problemBand]) {
      const [plo, phi] = bandRanges[problemBand];
      const x1 = this._freqX(plo);
      const x2 = this._freqX(phi);
      ctx.fillStyle = 'rgba(240, 92, 106, 0.08)';
      ctx.fillRect(x1, 0, x2 - x1, H);
      ctx.strokeStyle = 'rgba(240, 92, 106, 0.18)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x1, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x2, 0); ctx.lineTo(x2, H); ctx.stroke();
      ctx.setLineDash([]);
    }

    this._drawGrid(ctx);

    // Build spectrum path
    const binCount = analyzer.analyser.frequencyBinCount;
    const binSize = analyzer.sampleRate / analyzer.fftSize;

    ctx.beginPath();
    let first = true;
    for (let i = 1; i < binCount; i++) {
      const freq = i * binSize;
      if (freq < 20 || freq > 20000) continue;
      const x = this._freqX(freq);
      const db = fftData[i];
      const norm = Math.max(0, Math.min(1, (db + 90) / 90));
      const y = H * (1 - norm);
      if (first) { ctx.moveTo(x, H); ctx.lineTo(x, y); first = false; }
      else ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0,   'rgba(240, 92, 106, 0.92)');
    grad.addColorStop(0.25,'rgba(245, 200, 66, 0.72)');
    grad.addColorStop(0.6, 'rgba(61, 220, 132, 0.50)');
    grad.addColorStop(1,   'rgba(61, 220, 132, 0.05)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Bright top line
    ctx.beginPath();
    first = true;
    for (let i = 1; i < binCount; i++) {
      const freq = i * binSize;
      if (freq < 20 || freq > 20000) continue;
      const x = this._freqX(freq);
      const db = fftData[i];
      const norm = Math.max(0, Math.min(1, (db + 90) / 90));
      const y = H * (1 - norm);
      if (first) { ctx.moveTo(x, y); first = false; }
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  _drawGrid(ctx) {
    const { W, H } = this;

    // Horizontal dB lines
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.font = '9px monospace';
    for (const db of [-80, -60, -40, -20, -6]) {
      const y = H * (1 - (db + 90) / 90);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
      ctx.fillText(`${db}`, 2, y - 2);
    }

    // Vertical frequency lines
    for (const freq of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = this._freqX(freq);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
  }
}
