class AudioAnalyzer {
  constructor(fftSize = 4096) {
    this.fftSize = fftSize;
    this.audioContext = null;
    this.analyser = null;
    this.source = null;
    this.stream = null;
    this.fftData = null;
    this.timeData = null;
    this.isRunning = false;
    this.sampleRate = 44100;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioContext = new AudioCtx();
    this.sampleRate = this.audioContext.sampleRate;

    // Resume context if suspended (mobile browser policy)
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = this.fftSize;
    this.analyser.smoothingTimeConstant = 0.82;
    this.analyser.minDecibels = -90;
    this.analyser.maxDecibels = 0;

    this.source = this.audioContext.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);

    this.fftData = new Float32Array(this.analyser.frequencyBinCount);
    this.timeData = new Float32Array(this.fftSize);
    this.isRunning = true;
  }

  stop() {
    this.isRunning = false;
    if (this.source) { this.source.disconnect(); this.source = null; }
    if (this.stream) { this.stream.getTracks().forEach(t => t.stop()); this.stream = null; }
    if (this.audioContext) { this.audioContext.close(); this.audioContext = null; }
    this.fftData = null;
    this.timeData = null;
  }

  update() {
    if (!this.isRunning || !this.analyser) return;
    this.analyser.getFloatFrequencyData(this.fftData);
    this.analyser.getFloatTimeDomainData(this.timeData);
  }

  // Average power (dB) for a frequency band
  getBandPower(lowHz, highHz) {
    if (!this.fftData) return -90;
    const binCount = this.analyser.frequencyBinCount;
    const binSize = this.sampleRate / this.fftSize;

    const lo = Math.max(0, Math.round(lowHz / binSize));
    const hi = Math.min(binCount - 1, Math.round(highHz / binSize));
    if (lo >= hi) return -90;

    let sumLinear = 0;
    let count = 0;
    for (let i = lo; i <= hi; i++) {
      const db = this.fftData[i];
      if (db > -90) {
        sumLinear += Math.pow(10, db / 10);
        count++;
      }
    }
    if (count === 0) return -90;
    return 10 * Math.log10(sumLinear / count);
  }

  // RMS in dBFS from time-domain data
  getRMS() {
    if (!this.timeData) return -90;
    let sum = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      sum += this.timeData[i] * this.timeData[i];
    }
    const rms = Math.sqrt(sum / this.timeData.length);
    return rms > 1e-9 ? 20 * Math.log10(rms) : -90;
  }

  // True peak in dBFS
  getPeak() {
    if (!this.timeData) return -90;
    let peak = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const abs = Math.abs(this.timeData[i]);
      if (abs > peak) peak = abs;
    }
    return peak > 1e-9 ? 20 * Math.log10(peak) : -90;
  }

  getAllBands() {
    return {
      subbass: this.getBandPower(20, 60),
      bass:    this.getBandPower(60, 250),
      lowMid:  this.getBandPower(250, 800),
      mid:     this.getBandPower(800, 2500),
      highMid: this.getBandPower(2500, 6000),
      high:    this.getBandPower(6000, 20000),
    };
  }
}
