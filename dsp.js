import FFT from "https://esm.sh/fft.js@4.0.4";

class ArbitraryFFT {
  constructor(size) {
    this.size = size;
    let m = 1;
    while (m < 2 * size - 1) m *= 2;
    this.m = m;
    this.fft = new FFT(m);
    this.chirpRe = new Float32Array(size);
    this.chirpIm = new Float32Array(size);
    for (let n = 0; n < size; n++) {
      const phi = -Math.PI * ((n * n) % (2 * size)) / size;
      this.chirpRe[n] = Math.cos(phi);
      this.chirpIm[n] = Math.sin(phi);
    }
    const bPad = new Array(m * 2).fill(0);
    bPad[0] = 1;
    for (let n = 1; n < size; n++) {
      const phi = Math.PI * ((n * n) % (2 * size)) / size;
      const re = Math.cos(phi), im = Math.sin(phi);
      bPad[2 * n] = re; bPad[2 * n + 1] = im;
      bPad[2 * (m - n)] = re; bPad[2 * (m - n) + 1] = im;
    }
    this.bFreq = this.fft.createComplexArray();
    this.fft.transform(this.bFreq, bPad);
  }
  transform(xRe, xIm, outRe, outIm) {
    const n = this.size, m = this.m;
    const aPad = new Array(m * 2).fill(0);
    for (let i = 0; i < n; i++) {
      const xr = xRe[i] || 0, xi = xIm ? (xIm[i] || 0) : 0;
      const wr = this.chirpRe[i], wi = this.chirpIm[i];
      aPad[2 * i] = xr * wr - xi * wi;
      aPad[2 * i + 1] = xr * wi + xi * wr;
    }
    const aFreq = this.fft.createComplexArray();
    this.fft.transform(aFreq, aPad);
    for (let i = 0; i < m; i++) {
      const ar = aFreq[2 * i], ai = aFreq[2 * i + 1];
      const br = this.bFreq[2 * i], bi = this.bFreq[2 * i + 1];
      aFreq[2 * i] = ar * br - ai * bi;
      aFreq[2 * i + 1] = ar * bi + ai * br;
    }
    const conv = this.fft.createComplexArray();
    this.fft.inverseTransform(conv, aFreq);
    for (let k = 0; k < n; k++) {
      const cr = conv[2 * k], ci = conv[2 * k + 1];
      const wr = this.chirpRe[k], wi = this.chirpIm[k];
      outRe[k] = cr * wr - ci * wi;
      outIm[k] = cr * wi + ci * wr;
    }
  }
  inverseTransform(xRe, xIm, outRe, outIm) {
    const negIm = new Float32Array(this.size);
    for (let i = 0; i < this.size; i++) negIm[i] = -(xIm[i] || 0);
    this.transform(xRe, negIm, outRe, outIm);
    const scale = 1 / this.size;
    for (let i = 0; i < this.size; i++) {
      outRe[i] *= scale;
      outIm[i] *= -scale;
    }
  }
}

function hannPeriodic(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

function padReflect(x, pad) {
  const out = new Float32Array(x.length + 2 * pad);
  for (let i = 0; i < pad; i++) out[i] = x[pad - i] || 0;
  out.set(x, pad);
  for (let i = 0; i < pad; i++) out[pad + x.length + i] = x[x.length - 2 - i] || 0;
  return out;
}

export class STFT {
  constructor(nFft, hop) {
    this.nFft = nFft;
    this.hop = hop;
    this.window = hannPeriodic(nFft);
    this.fft = new ArbitraryFFT(nFft);
  }
  forward(signal) {
    const half = this.nFft >> 1;
    const padded = padReflect(signal, half);
    const numFrames = Math.floor(signal.length / this.hop) + 1;
    const numBins = half + 1;
    const re = new Float32Array(numBins * numFrames);
    const im = new Float32Array(numBins * numFrames);
    const buf = new Float32Array(this.nFft);
    const outR = new Float32Array(this.nFft);
    const outI = new Float32Array(this.nFft);
    for (let f = 0; f < numFrames; f++) {
      const start = f * this.hop;
      for (let i = 0; i < this.nFft; i++) buf[i] = (padded[start + i] || 0) * this.window[i];
      this.fft.transform(buf, null, outR, outI);
      for (let k = 0; k < numBins; k++) {
        re[k * numFrames + f] = outR[k];
        im[k * numFrames + f] = outI[k];
      }
    }
    return { numFrames, numBins, re, im };
  }
  inverse(frames, length) {
    const { numFrames, numBins, re, im } = frames;
    const half = this.nFft >> 1;
    const paddedLen = length + this.nFft;
    const out = new Float32Array(paddedLen);
    const norm = new Float32Array(paddedLen);
    const fullR = new Float32Array(this.nFft);
    const fullI = new Float32Array(this.nFft);
    const timeR = new Float32Array(this.nFft);
    const timeI = new Float32Array(this.nFft);
    for (let f = 0; f < numFrames; f++) {
      for (let k = 0; k < numBins; k++) {
        fullR[k] = re[k * numFrames + f] || 0;
        fullI[k] = im[k * numFrames + f] || 0;
      }
      for (let k = numBins; k < this.nFft; k++) {
        const mirror = this.nFft - k;
        fullR[k] = re[mirror * numFrames + f] || 0;
        fullI[k] = -(im[mirror * numFrames + f] || 0);
      }
      this.fft.inverseTransform(fullR, fullI, timeR, timeI);
      const start = f * this.hop;
      for (let i = 0; i < this.nFft; i++) {
        const w = this.window[i];
        out[start + i] += timeR[i] * w;
        norm[start + i] += w * w;
      }
    }
    const result = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const idx = i + half, n = norm[idx];
      result[i] = n > 1e-10 ? out[idx] / n : 0;
    }
    return result;
  }
}
