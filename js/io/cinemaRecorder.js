// ==========================================================================
// Zero-Dependency 60 FPS Cinema Recorder (H.264 MP4 / WebM MediaRecorder)
// ==========================================================================

const MP4_VIDEO_CODECS = Object.freeze([
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4'
]);

const WEBM_VIDEO_CODECS = Object.freeze([
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm'
]);

const VALID_STATES = new Set(['idle', 'recording', 'paused', 'finalizing', 'error']);
const VALID_RES = new Set(['1080p', '1440p', 'source']);
const VALID_FORMATS = new Set(['auto', 'mp4', 'webm']);
const VALID_SCOPES = new Set(['free', 'single_tour', 'all_lines_tour']);

function clampEvenDim(value, fallback = 1920) {
  const num = Number(value);
  const raw = Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
  const even = raw & ~1;
  return even >= 2 ? even : 2;
}

function formatFileTimestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}` +
    `-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  );
}

function formatClock(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function probeCapabilitiesInternal() {
  const hasRecorder = typeof MediaRecorder !== 'undefined';
  const canProbe = hasRecorder && typeof MediaRecorder.isTypeSupported === 'function';
  if (!hasRecorder || !canProbe) {
    return {
      supported: false,
      hasMp4: false,
      hasWebm: false,
      preferredMime: '',
      mimeType: '',
      preferredFormat: null,
      mp4Mime: '',
      webmMime: ''
    };
  }

  const isSupported = (mime) => {
    try {
      return Boolean(MediaRecorder.isTypeSupported(mime));
    } catch (_) {
      return false;
    }
  };

  const mp4Mime = MP4_VIDEO_CODECS.find(isSupported) || '';
  const webmMime = WEBM_VIDEO_CODECS.find(isSupported) || '';
  const hasMp4 = Boolean(mp4Mime);
  const hasWebm = Boolean(webmMime);
  const preferredMime = mp4Mime || webmMime || '';
  const preferredFormat = hasMp4 ? 'mp4' : (hasWebm ? 'webm' : null);

  return {
    supported: hasMp4 || hasWebm,
    hasMp4,
    hasWebm,
    preferredMime,
    mimeType: preferredMime,
    preferredFormat,
    mp4Mime,
    webmMime
  };
}

function defaultBitrateForResolution(width, height, fps) {
  const pixels = width * height;
  const fpsFactor = fps >= 50 ? 1.35 : 1.0;
  if (pixels >= 2560 * 1400) return Math.round(16_000_000 * fpsFactor);
  if (pixels >= 1920 * 1040) return Math.round(11_000_000 * fpsFactor);
  return Math.round(7_500_000 * fpsFactor);
}

export class CinemaRecorder {
  /**
   * Probe video-only MediaRecorder codecs without any audio tracks or mp4a codecs.
   * @returns {{ supported: boolean, hasMp4: boolean, hasWebm: boolean, preferredMime: string, mimeType: string, preferredFormat: 'mp4'|'webm'|null }}
   */
  static detectCapabilities() {
    const probed = probeCapabilitiesInternal();
    return {
      supported: probed.supported,
      hasMp4: probed.hasMp4,
      hasWebm: probed.hasWebm,
      preferredMime: probed.preferredMime,
      mimeType: probed.mimeType,
      preferredFormat: probed.preferredFormat
    };
  }

  constructor({
    canvas = null,
    renderNow = null,
    registerPostRenderHook = null,
    getViewportSize = null,
    onLockResolution = null,
    onUnlockResolution = null,
    getPresentationState = null,
    getHudStats = null,
    onStateChange = null,
    onAutoStop = null
  } = {}) {
    this._hooks = {
      canvas,
      renderNow,
      registerPostRenderHook,
      getViewportSize,
      onLockResolution,
      onUnlockResolution,
      getPresentationState,
      getHudStats,
      onStateChange,
      onAutoStop
    };

    this._options = {
      resolution: '1080p',
      fps: 60,
      formatPref: 'auto',
      overlayKpi: false,
      scope: 'free',
      maxDurationSec: null,
      videoBitsPerSecond: null,
      filenamePrefix: 'factory-cinema',
      timesliceMs: 1000,
      autoDownload: true
    };

    this._state = 'idle';
    this._disposed = false;
    this._pauseReason = null;
    this._lastError = null;

    this._mediaRecorder = null;
    this._sourceStream = null;
    this._outputStream = null;
    this._compositeCanvas = null;
    this._compositeCtx = null;

    this._chunks = [];
    this._bytesRecorded = 0;
    this._activeMimeType = '';
    this._activeFormat = null;
    this._activeConfig = null;
    this._activeResolution = { width: 1920, height: 1080 };
    this._resolutionLocked = false;
    this._postRenderHookLocked = false;
    this._compositePendingInit = false;
    this._compositedDuringInit = false;

    this._activeRecordedMs = 0;
    this._segmentStartMs = 0;
    this._lastFrameTs = 0;
    this._lastPostRenderTs = 0;
    this._rafId = 0;
    this._fallbackTimerId = 0;

    this._tourCyclesCompleted = 0;
    this._visitedTourKeys = new Set();
    this._autoStopTriggered = false;
    this._stopPromise = null;
    this._recorderStopResolve = null;

    this._wakeLockSentinel = null;
    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
    this._visibilityAttached = false;
  }

  /**
   * Update recording options before or between sessions.
   */
  configure(opts = {}) {
    if (!opts || typeof opts !== 'object') return { ...this._options };
    const next = { ...this._options };

    if (VALID_RES.has(opts.resolution)) {
      next.resolution = opts.resolution;
    }
    if (opts.fps !== undefined) {
      const fpsNum = Number(opts.fps);
      if (Number.isFinite(fpsNum) && fpsNum > 0) {
        next.fps = fpsNum <= 30 ? 30 : 60;
      }
    }
    if (VALID_FORMATS.has(opts.formatPref)) {
      next.formatPref = opts.formatPref;
    }
    if (opts.overlayKpi !== undefined) {
      next.overlayKpi = Boolean(opts.overlayKpi);
    }
    if (VALID_SCOPES.has(opts.scope)) {
      next.scope = opts.scope;
    }
    if (opts.maxDurationSec !== undefined) {
      const d = Number(opts.maxDurationSec);
      next.maxDurationSec = Number.isFinite(d) && d > 0 ? d : null;
    }
    if (opts.videoBitsPerSecond !== undefined) {
      const bps = Number(opts.videoBitsPerSecond);
      next.videoBitsPerSecond = Number.isFinite(bps) && bps > 0 ? Math.round(bps) : null;
    }
    if (typeof opts.filenamePrefix === 'string' && opts.filenamePrefix.trim()) {
      next.filenamePrefix = opts.filenamePrefix.trim().replace(/[^a-zA-Z0-9_-]+/g, '-');
    }
    if (opts.timesliceMs !== undefined) {
      const ts = Number(opts.timesliceMs);
      if (Number.isFinite(ts) && ts >= 100) next.timesliceMs = Math.round(ts);
    }
    if (opts.autoDownload !== undefined) {
      next.autoDownload = Boolean(opts.autoDownload);
    }

    this._options = next;
    return { ...this._options };
  }

  getState() {
    const capabilities = CinemaRecorder.detectCapabilities();
    const elapsedMs = this._getElapsedMs();
    return {
      state: this._state,
      supported: capabilities.supported,
      capabilities,
      config: { ...this._options },
      activeMimeType: this._activeMimeType,
      activeFormat: this._activeFormat,
      resolution: { ...this._activeResolution },
      fps: this._activeConfig ? this._activeConfig.fps : this._options.fps,
      elapsedMs,
      elapsedSec: Math.round((elapsedMs / 1000) * 10) / 10,
      chunksCount: this._chunks.length,
      bytesRecorded: this._bytesRecorded,
      tourCyclesCompleted: this._tourCyclesCompleted,
      pauseReason: this._pauseReason,
      lastError: this._lastError
    };
  }

  async start(opts = {}) {
    if (this._disposed) {
      return { ok: false, reason: 'disposed', error: 'Recorder has been disposed' };
    }
    if (this._state === 'recording' || this._state === 'paused' || this._state === 'finalizing') {
      return { ok: false, reason: 'busy', state: this._state };
    }

    const config = this.configure(opts);
    const caps = probeCapabilitiesInternal();
    if (!caps.supported) {
      this._lastError = 'unsupported';
      this._setState('error', { reason: 'unsupported' });
      return { ok: false, reason: 'unsupported', error: 'MediaRecorder video capture unsupported' };
    }

    const canvas = this._hooks.canvas;
    if (!canvas || typeof canvas.captureStream !== 'function') {
      this._lastError = 'no_canvas_stream';
      this._setState('error', { reason: 'no_canvas_stream' });
      return { ok: false, reason: 'no_canvas_stream', error: 'Canvas captureStream is unavailable' };
    }

    const picked = this._resolveMimeAndFormat(caps, config.formatPref);
    if (!picked.mimeType) {
      this._lastError = 'unsupported_format';
      this._setState('error', { reason: 'unsupported_format' });
      return { ok: false, reason: 'unsupported_format', error: 'Requested video format unsupported' };
    }

    const { width, height } = this._computeTargetDimensions(config.resolution, canvas);

    this._lastError = null;
    this._pauseReason = null;
    this._chunks = [];
    this._bytesRecorded = 0;
    this._activeRecordedMs = 0;
    this._segmentStartMs = 0;
    this._lastFrameTs = 0;
    this._lastPostRenderTs = 0;
    this._compositePendingInit = false;
    this._compositedDuringInit = false;
    this._tourCyclesCompleted = 0;
    this._visitedTourKeys.clear();
    this._autoStopTriggered = false;
    this._stopPromise = null;
    this._activeConfig = { ...config };
    this._activeMimeType = picked.mimeType;
    this._activeFormat = picked.format;
    this._activeResolution = { width, height };

    try {
      const fps = config.fps;
      this._lockResolution(width, height);

      if (config.overlayKpi) {
        this._initCompositeCanvas(width, height);
        this._compositePendingInit = true;
        this._compositedDuringInit = false;
        this._attachPostRenderCompositeHook();
      }

      this._safeCall(this._hooks.renderNow);

      let stream;
      if (config.overlayKpi) {
        this._compositePendingInit = false;
        if (!this._compositedDuringInit) {
          this._drawCompositeFrame();
        }
        stream = this._compositeCanvas.captureStream(fps);
        this._outputStream = stream;
      } else {
        stream = canvas.captureStream(fps);
        this._sourceStream = stream;
      }

      if (!stream) {
        throw new Error('captureStream returned null');
      }

      const bps = config.videoBitsPerSecond || defaultBitrateForResolution(width, height, fps);
      let recorder;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: picked.mimeType,
          videoBitsPerSecond: bps
        });
      } catch (_) {
        recorder = new MediaRecorder(stream, { mimeType: picked.mimeType });
      }

      this._mediaRecorder = recorder;
      this._attachMediaRecorderHandlers(recorder);
      this._attachVisibilityListener();

      const timeslice = config.timesliceMs || 1000;
      recorder.start(timeslice);

      const nowStart = performance.now();
      this._segmentStartMs = nowStart;
      if (!this._lastPostRenderTs) this._lastPostRenderTs = nowStart;
      if (!this._lastFrameTs) this._lastFrameTs = nowStart;
      this._setState('recording');
      this._startRenderHeartbeat();
      void this._acquireWakeLock();

      return {
        ok: true,
        mimeType: this._activeMimeType,
        format: this._activeFormat,
        width,
        height,
        fps,
        overlayKpi: config.overlayKpi,
        scope: config.scope
      };
    } catch (err) {
      const msg = err?.message || String(err);
      this._lastError = msg;
      try {
        await this._teardownSessionResources({ preserveErrorState: true });
      } finally {
        this._unregisterPostRenderHook();
        this._unlockResolution();
        this._setState('error', { reason: 'start_failed', error: msg });
      }
      return { ok: false, reason: 'start_failed', error: msg };
    }
  }

  pause(meta = {}) {
    if (this._state !== 'recording') return false;
    const reason = (meta && typeof meta.reason === 'string') ? meta.reason : 'manual';
    this._pauseReason = reason;

    if (this._segmentStartMs > 0) {
      this._activeRecordedMs += Math.max(0, performance.now() - this._segmentStartMs);
      this._segmentStartMs = 0;
    }

    try {
      if (this._mediaRecorder && this._mediaRecorder.state === 'recording') {
        this._mediaRecorder.pause();
      }
    } catch (_) {}

    this._releaseWakeLock();
    this._setState('paused', { reason });
    return true;
  }

  async resume() {
    if (this._state !== 'paused') return false;
    if (typeof document !== 'undefined' && document.hidden) return false;

    this._pauseReason = null;
    try {
      if (this._mediaRecorder && this._mediaRecorder.state === 'paused') {
        this._mediaRecorder.resume();
      }
    } catch (err) {
      this._lastError = err?.message || String(err);
      return false;
    }

    this._segmentStartMs = performance.now();
    this._lastFrameTs = 0;
    this._lastPostRenderTs = 0;
    this._setState('recording');
    this._startRenderHeartbeat();
    await this._acquireWakeLock();
    return true;
  }

  async stop(reason = 'manual') {
    if (this._stopPromise) {
      return this._stopPromise;
    }
    if (this._state !== 'recording' && this._state !== 'paused') {
      return { ok: false, reason: 'not_recording', state: this._state };
    }

    const activePromise = this._performStop(reason);
    this._stopPromise = activePromise;
    try {
      return await activePromise;
    } finally {
      if (this._stopPromise === activePromise) {
        this._stopPromise = null;
      }
    }
  }

  notifyTourCycleComplete(meta = null) {
    if (this._state !== 'recording' || this._autoStopTriggered) return false;
    const scope = this._activeConfig?.scope || this._options.scope;
    if (scope !== 'single_tour' && scope !== 'all_lines_tour') return false;

    this._tourCyclesCompleted += 1;

    if (scope === 'single_tour') {
      this._triggerAutoStop('single_tour_complete');
      return true;
    }

    if (scope === 'all_lines_tour') {
      const pres = this._safeCall(this._hooks.getPresentationState) || {};
      const info = meta && typeof meta === 'object' ? { ...pres, ...meta } : pres;

      if (info.allLinesCompleted === true || info.completedAllLines === true || info.isFinalTrack === true) {
        this._triggerAutoStop('all_lines_tour_complete');
        return true;
      }

      const trackKey = info.trackKey ?? info.currentTrackKey ?? info.trackIdx;
      if (trackKey !== undefined && trackKey !== null) {
        this._visitedTourKeys.add(String(trackKey));
      }

      let targetCount = 0;
      const numericTarget =
        Number(info.lineTracksCount) ||
        Number(info.totalLines) ||
        Number(info.tracksCount) ||
        Number(info.lineCount) ||
        0;
      if (numericTarget > 0) {
        targetCount = Math.floor(numericTarget);
      } else if (Array.isArray(info.tracks) && info.tracks.length > 0) {
        targetCount = info.tracks.length;
      } else {
        targetCount = 1;
      }

      if (this._tourCyclesCompleted >= targetCount || this._visitedTourKeys.size >= targetCount) {
        this._triggerAutoStop('all_lines_tour_complete');
        return true;
      }
    }

    return false;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._stopRenderHeartbeat();
    this._detachVisibilityListener();
    this._autoStopTriggered = true;

    try {
      const rec = this._mediaRecorder;
      if (rec && (rec.state === 'recording' || rec.state === 'paused')) {
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.onerror = null;
        try {
          rec.stop();
        } catch (_) {}
      }
    } finally {
      try {
        this._resolvePendingStop();
        this._chunks.length = 0;
        this._chunks = [];
        this._bytesRecorded = 0;
        this._stopAllStreams();
        this._disposeCompositeCanvas();
        void this._releaseWakeLock();
      } finally {
        this._unregisterPostRenderHook();
        this._unlockResolution();
        this._mediaRecorder = null;
        this._activeConfig = null;
        this._state = 'idle';
      }
    }
  }

  // ------------------------------------------------------------------------
  // Internal Implementation Helpers
  // ------------------------------------------------------------------------

  _resolveMimeAndFormat(caps, formatPref) {
    if (formatPref === 'mp4') {
      if (caps.hasMp4) return { mimeType: caps.mp4Mime, format: 'mp4' };
      if (caps.hasWebm) return { mimeType: caps.webmMime, format: 'webm' };
      return { mimeType: '', format: null };
    }
    if (formatPref === 'webm') {
      if (caps.hasWebm) return { mimeType: caps.webmMime, format: 'webm' };
      if (caps.hasMp4) return { mimeType: caps.mp4Mime, format: 'mp4' };
      return { mimeType: '', format: null };
    }
    if (caps.hasMp4) return { mimeType: caps.mp4Mime, format: 'mp4' };
    if (caps.hasWebm) return { mimeType: caps.webmMime, format: 'webm' };
    return { mimeType: '', format: null };
  }

  _computeTargetDimensions(preset, canvas) {
    if (preset === '1080p') return { width: 1920, height: 1080 };
    if (preset === '1440p') return { width: 2560, height: 1440 };

    const vp = this._safeCall(this._hooks.getViewportSize);
    const dpr = typeof window !== 'undefined' ? (Number(window.devicePixelRatio) || 1) : 1;
    const rawW = vp?.width ?? vp?.w ?? (canvas?.clientWidth ? canvas.clientWidth * dpr : canvas?.width);
    const rawH = vp?.height ?? vp?.h ?? (canvas?.clientHeight ? canvas.clientHeight * dpr : canvas?.height);

    return {
      width: clampEvenDim(rawW, 1920),
      height: clampEvenDim(rawH, 1080)
    };
  }

  _lockResolution(width, height) {
    this._hooks.onLockResolution?.(width, height);
    this._resolutionLocked = true;
  }

  _unlockResolution() {
    if (!this._resolutionLocked) return;
    this._resolutionLocked = false;
    try {
      this._hooks.onUnlockResolution?.();
    } catch (_) {}
  }

  _attachPostRenderCompositeHook() {
    const reg = this._hooks.registerPostRenderHook;
    if (typeof reg !== 'function') {
      this._postRenderHookLocked = false;
      return false;
    }
    const onPostRender = () => {
      if (this._disposed || !this._postRenderHookLocked) return;
      const now = performance.now();
      this._lastPostRenderTs = now;
      this._lastFrameTs = now;
      if (!this._activeConfig?.overlayKpi || !this._compositeCtx || !this._compositeCanvas) return;

      if (this._state === 'recording') {
        if (this._activeConfig.maxDurationSec && this._getElapsedMs() >= this._activeConfig.maxDurationSec * 1000) {
          this._triggerAutoStop('max_duration');
          return;
        }
        this._drawCompositeFrame();
      } else if (this._compositePendingInit) {
        this._drawCompositeFrame();
        this._compositedDuringInit = true;
      }
    };
    this._postRenderHookLocked = true;
    reg(onPostRender);
    return true;
  }

  _unregisterPostRenderHook() {
    this._compositePendingInit = false;
    if (!this._postRenderHookLocked) return;
    this._postRenderHookLocked = false;
    try {
      this._hooks.registerPostRenderHook?.(null);
    } catch (_) {}
  }

  _initCompositeCanvas(width, height) {
    if (typeof document === 'undefined') {
      throw new Error('Composite HUD canvas requires document');
    }
    if (!this._compositeCanvas) {
      this._compositeCanvas = document.createElement('canvas');
    }
    this._compositeCanvas.width = width;
    this._compositeCanvas.height = height;
    this._compositeCtx = this._compositeCanvas.getContext('2d', { alpha: false });
    if (!this._compositeCtx) {
      throw new Error('Failed to acquire 2D context for HUD composite');
    }
    this._compositeCtx.imageSmoothingEnabled = true;
    this._compositeCtx.imageSmoothingQuality = 'high';
  }

  _disposeCompositeCanvas() {
    if (this._compositeCanvas) {
      this._compositeCanvas.width = 0;
      this._compositeCanvas.height = 0;
    }
    this._compositeCanvas = null;
    this._compositeCtx = null;
  }

  _drawCompositeFrame() {
    const ctx = this._compositeCtx;
    const comp = this._compositeCanvas;
    const src = this._hooks.canvas;
    if (!ctx || !comp || !src) return;

    const w = comp.width;
    const h = comp.height;
    ctx.drawImage(src, 0, 0, w, h);

    const stats = this._safeCall(this._hooks.getHudStats) || {};
    this._drawHudStrip(ctx, w, h, stats);
  }

  _drawHudStrip(ctx, w, h, stats) {
    const scale = Math.max(0.72, Math.min(1.5, w / 1920));
    const padX = Math.round(28 * scale);
    const padY = Math.round(24 * scale);
    const barH = Math.round(68 * scale);
    const barW = Math.min(w - padX * 2, Math.round(860 * scale));
    const barX = padX;
    const barY = h - padY - barH;

    ctx.save();
    drawRoundedRectPath(ctx, barX, barY, barW, barH, Math.round(14 * scale));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fill();
    ctx.lineWidth = Math.max(1, scale);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.stroke();

    const isRunning = Boolean(stats.running);
    const lineName = String(stats.lineName || stats.lineLabel || stats.title || 'FactoryCAD Studio');
    const simSecNum = Number(stats.simTime);
    const simTime = (stats.simTime !== undefined && stats.simTime !== null && Number.isFinite(simSecNum))
      ? `${simSecNum.toFixed(1)}s`
      : '';
    const outputVal = stats.outputTotal ?? stats.output ?? 0;
    const uphVal = stats.uph ?? stats.throughputPerHour ?? 0;
    const ctVal = Number(stats.ctSec ?? stats.cycleTimeSec ?? 0) || 0;
    const yieldNum = Number(stats.yieldPct);
    const yieldVal = (stats.yieldPct !== undefined && stats.yieldPct !== null && Number.isFinite(yieldNum))
      ? `${yieldNum.toFixed(1)}%`
      : '100%';

    // Status indicator dot
    const dotX = barX + Math.round(20 * scale);
    const dotY = barY + Math.round(barH * 0.5);
    ctx.beginPath();
    ctx.arc(dotX, dotY, Math.round(5.5 * scale), 0, Math.PI * 2);
    ctx.fillStyle = isRunning ? '#10b981' : '#f59e0b';
    ctx.fill();

    // Line title & status subtitle
    const titleX = dotX + Math.round(14 * scale);
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${Math.round(16 * scale)}px Inter, "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    const maxTitleW = Math.round(220 * scale);
    ctx.fillText(lineName, titleX, barY + Math.round(24 * scale), maxTitleW);

    ctx.fillStyle = 'rgba(203, 213, 225, 0.86)';
    ctx.font = `500 ${Math.round(12 * scale)}px Inter, "Segoe UI", system-ui, sans-serif`;
    const subLeft = simTime ? `${isRunning ? 'LIVE' : 'STANDBY'} · T=${simTime}` : (isRunning ? 'LIVE' : 'STANDBY');
    ctx.fillText(subLeft, titleX, barY + Math.round(46 * scale), maxTitleW);

    // Metric cells
    const cells = [
      { k: 'OUT', v: String(outputVal) },
      { k: 'UPH', v: `${Number(uphVal || 0).toLocaleString('en-US')}` },
      { k: 'C.T', v: ctVal > 0 ? `${Number(ctVal).toFixed(1)}s` : '—' },
      { k: 'YIELD', v: yieldVal },
      { k: 'REC', v: formatClock(this._getElapsedMs()) }
    ];

    const startColsX = barX + Math.round(270 * scale);
    const colSpan = Math.max(82 * scale, (barW - (startColsX - barX) - Math.round(16 * scale)) / cells.length);

    for (let i = 0; i < cells.length; i++) {
      const cx = startColsX + i * colSpan;
      // Subtle vertical separator
      ctx.beginPath();
      ctx.moveTo(cx - Math.round(10 * scale), barY + Math.round(14 * scale));
      ctx.lineTo(cx - Math.round(10 * scale), barY + barH - Math.round(14 * scale));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.stroke();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.92)';
      ctx.font = `600 ${Math.round(10.5 * scale)}px Inter, "Segoe UI", system-ui, sans-serif`;
      ctx.fillText(cells[i].k, cx, barY + Math.round(22 * scale));

      ctx.fillStyle = i === cells.length - 1 ? '#f87171' : '#f8fafc';
      ctx.font = `700 ${Math.round(15 * scale)}px Inter, "Segoe UI", system-ui, sans-serif`;
      ctx.fillText(cells[i].v, cx, barY + Math.round(45 * scale));
    }

    ctx.restore();
  }

  _attachMediaRecorderHandlers(recorder) {
    recorder.ondataavailable = (ev) => {
      if (ev && ev.data && ev.data.size > 0) {
        this._chunks.push(ev.data);
        this._bytesRecorded += ev.data.size;
      }
    };

    recorder.onstop = () => {
      this._resolvePendingStop();
    };

    recorder.onerror = (ev) => {
      const msg = ev?.error?.message || ev?.message || 'MediaRecorder runtime error';
      this._lastError = msg;
      this._resolvePendingStop();
      if (this._state === 'recording' || this._state === 'paused') {
        void this._abortOnRuntimeError(msg);
      }
    };
  }

  _resolvePendingStop() {
    if (this._recorderStopResolve) {
      const fn = this._recorderStopResolve;
      this._recorderStopResolve = null;
      fn();
    }
  }

  async _performStop(reason) {
    this._setState('finalizing', { reason });
    this._stopRenderHeartbeat();
    this._detachVisibilityListener();

    if (this._segmentStartMs > 0) {
      this._activeRecordedMs += Math.max(0, performance.now() - this._segmentStartMs);
      this._segmentStartMs = 0;
    }

    const durationMs = this._activeRecordedMs;
    const rec = this._mediaRecorder;
    let blobSize = 0;
    let filename = '';
    const mimeType = this._activeMimeType || rec?.mimeType || 'video/webm';
    const format = this._activeFormat || (mimeType.includes('mp4') ? 'mp4' : 'webm');
    let resultPayload = null;

    try {
      if (rec && rec.state !== 'inactive') {
        await new Promise((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          this._recorderStopResolve = done;
          const timer = setTimeout(done, 4000);
          try {
            if (rec.state === 'recording') {
              try { rec.requestData?.(); } catch (_) {}
            }
            rec.stop();
          } catch (_) {
            done();
          }
        });
      }

      const blobType = this._chunks[0]?.type || mimeType;
      const blob = new Blob(this._chunks, { type: blobType });
      blobSize = blob.size;

      // Clear chunk buffers immediately once assembled into Blob
      this._chunks.length = 0;
      this._chunks = [];
      this._bytesRecorded = 0;

      if (blobSize > 0 && this._activeConfig?.autoDownload !== false) {
        const ext = format === 'mp4' ? 'mp4' : 'webm';
        const prefix = this._activeConfig?.filenamePrefix || 'factory-cinema';
        filename = `${prefix}-${formatFileTimestamp()}.${ext}`;
        this._triggerBlobDownload(blob, filename);
      }

      resultPayload = {
        ok: true,
        reason,
        filename,
        blobSize,
        mimeType: blobType,
        format,
        durationMs
      };
    } catch (err) {
      const msg = err?.message || String(err);
      this._lastError = msg;
      this._setState('error', { reason: 'finalize_failed', error: msg });
      resultPayload = { ok: false, reason: 'finalize_failed', error: msg };
    } finally {
      try {
        await this._teardownSessionResources({ preserveErrorState: true });
      } finally {
        this._unregisterPostRenderHook();
        this._unlockResolution();
      }
    }

    if (resultPayload?.ok && !this._disposed && this._state !== 'error') {
      this._setState('idle', { reason, filename, blobSize, durationMs });
    }
    return resultPayload;
  }

  async _abortOnRuntimeError(msg) {
    this._stopRenderHeartbeat();
    this._detachVisibilityListener();
    try {
      await this._teardownSessionResources({ preserveErrorState: true });
    } finally {
      this._unregisterPostRenderHook();
      this._unlockResolution();
      this._setState('error', { reason: 'runtime_error', error: msg });
    }
  }

  async _teardownSessionResources({ preserveErrorState = false } = {}) {
    try {
      this._stopRenderHeartbeat();
      this._detachVisibilityListener();
      this._resolvePendingStop();

      this._chunks.length = 0;
      this._chunks = [];
      this._bytesRecorded = 0;
      this._mediaRecorder = null;

      this._stopAllStreams();
      this._disposeCompositeCanvas();
      await this._releaseWakeLock();
    } finally {
      this._unregisterPostRenderHook();
      this._unlockResolution();
    }

    if (!preserveErrorState && this._state !== 'idle') {
      this._setState('idle');
    }
  }

  _stopAllStreams() {
    const streams = [this._sourceStream, this._outputStream];
    for (const s of streams) {
      if (!s || typeof s.getTracks !== 'function') continue;
      for (const track of s.getTracks()) {
        try { track.stop(); } catch (_) {}
      }
    }
    this._sourceStream = null;
    this._outputStream = null;
  }

  _startRenderHeartbeat() {
    this._stopRenderHeartbeat();
    if (this._state !== 'recording' && this._state !== 'paused') return;

    const targetFps = this._activeConfig?.fps || 60;
    const frameBudgetMs = 1000 / targetFps;
    const fallbackIdleGapMs = 1.4 * frameBudgetMs;
    const minIntervalMs = targetFps <= 30 ? 31.5 : 14.5;

    const tick = (nowTs) => {
      if (this._disposed || (this._state !== 'recording' && this._state !== 'paused')) {
        this._rafId = 0;
        return;
      }

      const now = typeof nowTs === 'number' ? nowTs : performance.now();

      if (this._state === 'recording' && this._activeConfig?.maxDurationSec) {
        if (this._getElapsedMs() >= this._activeConfig.maxDurationSec * 1000) {
          this._triggerAutoStop('max_duration');
          return;
        }
      }

      const usePostRenderHook = Boolean(this._activeConfig?.overlayKpi && this._postRenderHookLocked);
      if (usePostRenderHook) {
        // Lightweight fallback heartbeat: only kick renderNow() when main render loop did not fire within 1.4 * (1000 / fps) ms
        const lastRenderTs = this._lastPostRenderTs || this._lastFrameTs;
        if (!lastRenderTs || (now - lastRenderTs) >= fallbackIdleGapMs) {
          this._lastFrameTs = now;
          const prevPostTs = this._lastPostRenderTs;
          this._safeCall(this._hooks.renderNow);
          if (this._state === 'recording' && this._lastPostRenderTs === prevPostTs) {
            this._drawCompositeFrame();
          }
        }
      } else if (!this._lastFrameTs || (now - this._lastFrameTs) >= minIntervalMs) {
        this._lastFrameTs = now;
        // Maintain steady Three.js render cadence even when paused or idle so muxer PTS stays even
        this._safeCall(this._hooks.renderNow);
        if (this._state === 'recording' && this._activeConfig?.overlayKpi) {
          this._drawCompositeFrame();
        }
      }

      if (typeof requestAnimationFrame === 'function') {
        this._rafId = requestAnimationFrame(tick);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame(tick);
    } else {
      const intervalMs = Math.max(16, Math.round(frameBudgetMs));
      this._fallbackTimerId = setInterval(() => tick(performance.now()), intervalMs);
    }
  }

  _stopRenderHeartbeat() {
    if (this._rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = 0;
    if (this._fallbackTimerId) {
      clearInterval(this._fallbackTimerId);
    }
    this._fallbackTimerId = 0;
  }

  _triggerAutoStop(reason) {
    if (this._autoStopTriggered) return;
    this._autoStopTriggered = true;
    void this.stop(reason).then((result) => {
      try {
        this._hooks.onAutoStop?.({ reason, ...(result || {}) });
      } catch (_) {}
    });
  }

  _attachVisibilityListener() {
    if (this._visibilityAttached || typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this._visibilityAttached = true;
  }

  _detachVisibilityListener() {
    if (!this._visibilityAttached || typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this._visibilityAttached = false;
  }

  _handleVisibilityChange() {
    if (typeof document === 'undefined') return;
    if (document.hidden && this._state === 'recording') {
      this.pause({ reason: 'visibility_hidden' });
    }
  }

  async _acquireWakeLock() {
    if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return;
    if (this._wakeLockSentinel) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (this._disposed || this._state !== 'recording') {
        try { await sentinel?.release?.(); } catch (_) {}
        return;
      }
      this._wakeLockSentinel = sentinel;
      sentinel?.addEventListener?.('release', () => {
        if (this._wakeLockSentinel === sentinel) {
          this._wakeLockSentinel = null;
        }
      });
    } catch (_) {
      // Wake Lock is optional; gracefully ignore permission/battery denials
    }
  }

  async _releaseWakeLock() {
    const sentinel = this._wakeLockSentinel;
    this._wakeLockSentinel = null;
    if (!sentinel) return;
    try {
      await sentinel.release();
    } catch (_) {}
  }

  _triggerBlobDownload(blob, filename) {
    if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 1500);
  }

  _getElapsedMs() {
    if (this._state === 'recording' && this._segmentStartMs > 0) {
      return this._activeRecordedMs + Math.max(0, performance.now() - this._segmentStartMs);
    }
    return this._activeRecordedMs;
  }

  _setState(nextState, meta = null) {
    const normalized = VALID_STATES.has(nextState) ? nextState : 'idle';
    this._state = normalized;
    try {
      this._hooks.onStateChange?.(this.getState(), meta);
    } catch (_) {}
  }

  _safeCall(fn) {
    if (typeof fn !== 'function') return undefined;
    try {
      return fn();
    } catch (_) {
      return undefined;
    }
  }
}
