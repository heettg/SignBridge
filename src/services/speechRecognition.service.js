/**
 * SpeechRecognitionService – SignBridge
 *
 * Dual-engine real-time speech-to-text service supporting both English and Hindi:
 *   1. Native Web Speech API (SpeechRecognition / webkitSpeechRecognition)
 *      - Zero latency, zero download (used in Google Chrome, etc.)
 *   2. Local Whisper AI Fallback (@huggingface/transformers in a Web Worker)
 *      - Automatically activated when Native Web Speech API is unavailable or
 *        blocked by the browser (e.g. Microsoft Edge 'network' / 'service-not-allowed'
 *        errors, Firefox, Brave, or mic contention across multiple browser windows).
 *      - Uses the existing WebRTC audio track when available so two browsers on
 *        the same machine don't fight over exclusive audio capture.
 */

export const SPEECH_STATUS = {
  IDLE: 'IDLE',
  LOADING: 'LOADING',
  LISTENING: 'LISTENING',
  ERROR: 'ERROR',
  UNSUPPORTED: 'UNSUPPORTED'
}

export const SPEECH_ENGINE = {
  NATIVE: 'native',
  WHISPER: 'whisper'
}

function downsampleFloat32(buffer, inputRate, outputRate) {
  if (inputRate === outputRate) return buffer
  const ratio = inputRate / outputRate
  const newLength = Math.round(buffer.length / ratio)
  const result = new Float32Array(newLength)
  let offsetResult = 0
  let offsetBuffer = 0
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio)
    let accum = 0
    let count = 0
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i]
      count++
    }
    result[offsetResult] = count > 0 ? accum / count : 0
    offsetResult++
    offsetBuffer = nextOffsetBuffer
  }
  return result
}

function isWhisperHallucination(text, peakRms) {
  if (!text) return true
  const trimmed = text.trim()
  if (!trimmed) return true

  // Bracketed or parenthesized non-speech tags like [BLANK_AUDIO], (music), [Silence]
  if (/^[[(].*[\])]$/.test(trimmed)) return true
  if (/^[.\s,!?…-]+$/.test(trimmed)) return true

  const lower = trimmed.toLowerCase().replace(/[.,!?]/g, '').trim()
  // Common Whisper silence-noise artifacts when audio energy was weak
  if (peakRms < 0.035) {
    const noisePhrases = new Set([
      'thank you',
      'thanks for watching',
      'thank you for watching',
      'you',
      'bye',
      'subtitles by',
      'mbc'
    ])
    if (noisePhrases.has(lower)) return true
  }

  return false
}

export class SpeechRecognitionService {
  constructor(options = {}) {
    this.onTranscript   = options.onTranscript   || (() => {})
    this.onInterim      = options.onInterim      || (() => {})
    this.onStatusChange = options.onStatusChange || (() => {})
    this.onEngineChange = options.onEngineChange || (() => {})
    this.onProgress     = options.onProgress     || (() => {})
    this.onError        = options.onError        || (() => {})

    this.status         = SPEECH_STATUS.IDLE
    this.engine         = SPEECH_ENGINE.NATIVE
    this.lang           = options.lang || 'en-IN'
    this.isRunning      = false

    // Native Web Speech API state
    this.recognition          = null
    this.restartTimer         = null
    this.nativeLangOverride   = null
    this.nativeStartedAt      = 0
    this.nativeReceivedResult = false
    this.nativeRapidEnds      = 0
    this.audioCaptureErrors   = 0

    // Whisper Fallback state
    this.externalStream    = null
    this.whisperWorker     = null
    this.whisperReady      = false
    this.whisperStream     = null
    this.ownsWhisperStream = false
    this.audioContext      = null
    this.sourceNode        = null
    this.processorNode     = null
    this.muteGainNode      = null
    this.pendingJobs       = new Map()
    this.jobCounter        = 0
  }

  get isNativeSupported() {
    return !!(typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition))
  }

  get isWhisperSupported() {
    return !!(
      typeof window !== 'undefined' &&
      typeof Worker !== 'undefined' &&
      (window.AudioContext || window.webkitAudioContext)
    )
  }

  get isSupported() {
    return this.isNativeSupported || this.isWhisperSupported
  }

  /**
   * Provide the active WebRTC MediaStream so fallback capture can clone its
   * audio track instead of opening a conflicting hardware mic stream.
   */
  setAudioStream(stream) {
    this.externalStream = stream || null
  }

  setStatus(s) {
    if (this.status !== s) {
      this.status = s
      this.onStatusChange(s)
    }
  }

  setEngine(eng) {
    if (this.engine !== eng) {
      this.engine = eng
      this.onEngineChange(eng)
    }
  }

  setLanguage(newLang) {
    if (!newLang || this.lang === newLang) return
    console.log(`[SpeechRecognition] Language switched to: ${newLang}`)
    this.lang = newLang
    this.nativeLangOverride = null

    if (this.isRunning && this.engine === SPEECH_ENGINE.NATIVE && this.recognition) {
      try {
        this.recognition.abort()
      } catch { /* ignore */ }
    }
    // In Whisper mode, the next transcribed phrase automatically uses this.lang
  }

  start() {
    if (!this.isSupported) {
      this.setStatus(SPEECH_STATUS.UNSUPPORTED)
      this.onError('Speech recognition is not supported in this browser.')
      return false
    }

    if (this.isRunning) return true
    this.isRunning = true

    if (this.engine === SPEECH_ENGINE.WHISPER || !this.isNativeSupported) {
      this.setEngine(SPEECH_ENGINE.WHISPER)
      this._startWhisper()
    } else {
      this.nativeRapidEnds = 0
      this.audioCaptureErrors = 0
      this._startNative()
    }

    return true
  }

  // =========================================================================
  // ENGINE 1: Native Web Speech API (Chrome)
  // =========================================================================
  _startNative() {
    if (!this.isRunning || this.engine !== SPEECH_ENGINE.NATIVE) return

    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      this._switchToWhisper('Native Web Speech API unavailable')
      return
    }

    try {
      if (this.recognition) {
        try { this.recognition.abort() } catch { /* ignore */ }
        this.recognition = null
      }

      const activeLang = this.nativeLangOverride || this.lang
      this.recognition = new SpeechRecognition()
      this.recognition.lang            = activeLang
      this.recognition.continuous      = true
      this.recognition.interimResults  = true
      this.recognition.maxAlternatives = 1

      this.nativeStartedAt = Date.now()
      this.nativeReceivedResult = false

      this.recognition.onstart = () => {
        this.nativeStartedAt = Date.now()
        this.setStatus(SPEECH_STATUS.LISTENING)
        console.log(`[SpeechRecognition:Native] Listening (${activeLang})...`)
      }

      this.recognition.onresult = (event) => {
        this.nativeReceivedResult = true
        this.nativeRapidEnds = 0
        this.audioCaptureErrors = 0

        let interim = ''
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i]
          const transcript = item?.[0]?.transcript || ''
          if (item.isFinal) {
            const text = transcript.trim()
            if (text) {
              this.onTranscript({
                text,
                lang: this.lang,
                confidence: item[0].confidence || 0.95,
                engine: SPEECH_ENGINE.NATIVE
              })
            }
          } else {
            interim += transcript
          }
        }
        if (interim.trim()) {
          this.onInterim(interim.trim(), this.lang)
        }
      }

      this.recognition.onerror = (event) => {
        const errCode = event?.error
        if (errCode === 'no-speech' || errCode === 'aborted') {
          return
        }

        if (errCode === 'not-allowed') {
          console.error('[SpeechRecognition:Native] Microphone permission denied.')
          this.isRunning = false
          this.setStatus(SPEECH_STATUS.ERROR)
          this.onError('Microphone permission denied. Please allow mic access and try again.')
          return
        }

        // Edge & non-Google Chromium browsers immediately emit 'network' or 'service-not-allowed'
        if (errCode === 'network' || errCode === 'service-not-allowed') {
          console.info(`[SpeechRecognition:Native] Native speech unavailable (${errCode}). Switching to Local Whisper AI...`)
          this._switchToWhisper(`Browser Web Speech unavailable (${errCode})`)
          return
        }

        if (errCode === 'language-not-supported') {
          if (activeLang === 'en-IN' && !this.nativeLangOverride) {
            console.warn('[SpeechRecognition:Native] en-IN not supported by browser, trying en-US...')
            this.nativeLangOverride = 'en-US'
            return
          }
          console.info(`[SpeechRecognition:Native] Language ${activeLang} unsupported natively. Switching to Local Whisper AI...`)
          this._switchToWhisper(`Language ${activeLang} unsupported natively`)
          return
        }

        if (errCode === 'audio-capture') {
          this.audioCaptureErrors++
          console.warn(`[SpeechRecognition:Native] audio-capture error (${this.audioCaptureErrors})`)
          if (this.audioCaptureErrors >= 2) {
            this._switchToWhisper('Microphone capture busy in native engine')
          }
          return
        }

        console.warn('[SpeechRecognition:Native] Error:', errCode)
      }

      this.recognition.onend = () => {
        if (!this.isRunning || this.engine !== SPEECH_ENGINE.NATIVE) {
          if (!this.isRunning) this.setStatus(SPEECH_STATUS.IDLE)
          return
        }

        const elapsed = Date.now() - this.nativeStartedAt
        if (!this.nativeReceivedResult && elapsed < 1200) {
          this.nativeRapidEnds++
          if (this.nativeRapidEnds >= 3) {
            console.info('[SpeechRecognition:Native] Rapid disconnect loop detected. Switching to Local Whisper AI...')
            this._switchToWhisper('Native speech recognition closed repeatedly')
            return
          }
        } else {
          this.nativeRapidEnds = 0
        }

        this.restartTimer = setTimeout(() => {
          if (this.isRunning && this.engine === SPEECH_ENGINE.NATIVE) {
            this._startNative()
          }
        }, 180)
      }

      this.recognition.start()
    } catch (err) {
      console.warn('[SpeechRecognition:Native] Failed to start:', err.message)
      this._switchToWhisper(err.message)
    }
  }

  _switchToWhisper(reason) {
    if (!this.isRunning) return
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.recognition) {
      try { this.recognition.abort() } catch { /* ignore */ }
      this.recognition = null
    }

    if (!this.isWhisperSupported) {
      this.isRunning = false
      this.setStatus(SPEECH_STATUS.ERROR)
      this.onError(`Speech recognition failed (${reason}) and local AI fallback is unsupported in this browser.`)
      return
    }

    console.log(`[SpeechRecognition] Falling back to Whisper AI: ${reason}`)
    this.setEngine(SPEECH_ENGINE.WHISPER)
    this._startWhisper()
  }

  // =========================================================================
  // ENGINE 2: Local Whisper AI Fallback (Edge / Firefox / Cross-Browser)
  // =========================================================================
  _ensureWhisperWorker() {
    if (this.whisperWorker) return this.whisperWorker

    this.whisperWorker = new Worker(
      new URL('../workers/whisper.worker.js', import.meta.url),
      { type: 'module' }
    )

    this.whisperWorker.onmessage = (event) => {
      const msg = event.data || {}
      if (msg.type === 'status' || msg.type === 'progress') {
        this.onProgress({
          progress: msg.progress ?? 0,
          message: msg.message || `Loading Speech AI (${msg.progress ?? 0}%)...`
        })
      } else if (msg.type === 'ready') {
        this.whisperReady = true
        this.onProgress({ progress: 100, message: 'Speech AI Ready' })
        if (this.isRunning && this.engine === SPEECH_ENGINE.WHISPER && this.audioContext) {
          this.setStatus(SPEECH_STATUS.LISTENING)
        }
      } else if (msg.type === 'result') {
        const job = this.pendingJobs.get(msg.id)
        if (job) {
          this.pendingJobs.delete(msg.id)
          job.resolve(msg)
        }
      } else if (msg.type === 'error') {
        if (msg.id && this.pendingJobs.has(msg.id)) {
          const job = this.pendingJobs.get(msg.id)
          this.pendingJobs.delete(msg.id)
          job.reject(new Error(msg.message || 'Transcription failed'))
        } else {
          console.error('[SpeechRecognition:Whisper] Worker error:', msg.message)
          this.isRunning = false
          this._teardownWhisperAudio()
          this.setStatus(SPEECH_STATUS.ERROR)
          this.onError(msg.message || 'Failed to load offline Speech AI model.')
        }
      }
    }

    this.whisperWorker.onerror = (err) => {
      console.error('[SpeechRecognition:Whisper] Worker crashed:', err)
      this.isRunning = false
      this._teardownWhisperAudio()
      this.setStatus(SPEECH_STATUS.ERROR)
      this.onError('Speech AI worker encountered an error.')
    }

    return this.whisperWorker
  }

  async _startWhisper() {
    if (!this.isRunning) return

    try {
      this.setStatus(this.whisperReady ? SPEECH_STATUS.LISTENING : SPEECH_STATUS.LOADING)
      const worker = this._ensureWhisperWorker()
      if (!this.whisperReady) {
        worker.postMessage({ type: 'init' })
      }

      // 1. Obtain microphone stream — reuse cloned WebRTC audio track first
      let stream = null
      let ownsStream = false

      const liveTrack = this.externalStream?.getAudioTracks?.().find(t => t.readyState === 'live')
      if (liveTrack) {
        const clonedTrack = liveTrack.clone()
        clonedTrack.enabled = true
        stream = new MediaStream([clonedTrack])
        ownsStream = true
        console.log('[SpeechRecognition:Whisper] Using cloned WebRTC audio track')
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        })
        ownsStream = true
        console.log('[SpeechRecognition:Whisper] Acquired standalone microphone stream')
      }

      if (!this.isRunning) {
        if (ownsStream) stream.getTracks().forEach(t => t.stop())
        return
      }

      this.whisperStream = stream
      this.ownsWhisperStream = ownsStream

      // 2. Setup Web Audio capture + VAD
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      try {
        this.audioContext = new AudioCtx({ sampleRate: 16000 })
      } catch {
        this.audioContext = new AudioCtx()
      }

      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume()
      }

      const inputRate = this.audioContext.sampleRate
      this.sourceNode = this.audioContext.createMediaStreamSource(stream)
      this.processorNode = this.audioContext.createScriptProcessor(4096, 1, 1)
      this.muteGainNode = this.audioContext.createGain()
      this.muteGainNode.gain.value = 0

      // VAD state
      const preRollMaxSamples = Math.round(inputRate * 0.45)
      const maxSpeechSamples  = Math.round(inputRate * 9.5)
      const minSpeechSamples  = Math.round(inputRate * 0.45)
      const silenceStopMs     = 750

      let preRollChunks = []
      let preRollSamples = 0
      let speechChunks = []
      let speechSamples = 0
      let isSpeaking = false
      let lastSpeechMs = 0
      let noiseFloor = 0.008
      let peakRms = 0
      let interimSent = false

      const flushSegment = async () => {
        if (speechSamples < minSpeechSamples) {
          speechChunks = []
          speechSamples = 0
          peakRms = 0
          return
        }

        const merged = new Float32Array(speechSamples)
        let offset = 0
        for (const chunk of speechChunks) {
          merged.set(chunk, offset)
          offset += chunk.length
        }

        const segmentPeakRms = peakRms
        speechChunks = []
        speechSamples = 0
        peakRms = 0

        if (!this.whisperReady || !this.isRunning) return

        const audio16k = downsampleFloat32(merged, inputRate, 16000)
        const targetLang = this.lang
        const id = ++this.jobCounter

        try {
          const result = await new Promise((resolve, reject) => {
            this.pendingJobs.set(id, { resolve, reject })
            worker.postMessage(
              { type: 'transcribe', id, audio: audio16k, language: targetLang },
              [audio16k.buffer]
            )
          })

          if (!this.isRunning) return
          this.onInterim('', targetLang)

          if (!isWhisperHallucination(result.text, segmentPeakRms)) {
            this.onTranscript({
              text: result.text.trim(),
              lang: targetLang,
              confidence: 0.92,
              engine: SPEECH_ENGINE.WHISPER
            })
          }
        } catch (err) {
          console.warn('[SpeechRecognition:Whisper] Segment transcription warning:', err.message)
          this.onInterim('', targetLang)
        }
      }

      this.processorNode.onaudioprocess = (e) => {
        if (!this.isRunning || this.engine !== SPEECH_ENGINE.WHISPER) return
        const input = e.inputBuffer.getChannelData(0)
        const copy = new Float32Array(input.length)
        copy.set(input)

        let sumSq = 0
        for (let i = 0; i < copy.length; i++) {
          sumSq += copy[i] * copy[i]
        }
        const rms = Math.sqrt(sumSq / copy.length)
        const now = Date.now()
        const threshold = Math.max(0.013, noiseFloor * 2.4)

        if (!isSpeaking) {
          noiseFloor = Math.min(0.022, Math.max(0.004, noiseFloor * 0.94 + rms * 0.06))

          preRollChunks.push(copy)
          preRollSamples += copy.length
          while (preRollSamples > preRollMaxSamples && preRollChunks.length > 1) {
            const removed = preRollChunks.shift()
            preRollSamples -= removed.length
          }

          if (rms > threshold && this.whisperReady) {
            isSpeaking = true
            lastSpeechMs = now
            speechChunks = [...preRollChunks]
            speechSamples = preRollSamples
            preRollChunks = []
            preRollSamples = 0
            peakRms = rms
            interimSent = false
          }
        } else {
          speechChunks.push(copy)
          speechSamples += copy.length
          if (rms > peakRms) peakRms = rms

          if (rms > threshold * 0.8) {
            lastSpeechMs = now
            if (!interimSent && speechSamples > inputRate * 0.4) {
              interimSent = true
              this.onInterim('Listening…', this.lang)
            }
          }

          if (now - lastSpeechMs >= silenceStopMs || speechSamples >= maxSpeechSamples) {
            isSpeaking = false
            interimSent = false
            flushSegment()
          }
        }
      }

      this.sourceNode.connect(this.processorNode)
      this.processorNode.connect(this.muteGainNode)
      this.muteGainNode.connect(this.audioContext.destination)

      if (this.whisperReady) {
        this.setStatus(SPEECH_STATUS.LISTENING)
      }
    } catch (err) {
      console.error('[SpeechRecognition:Whisper] Failed to start audio capture:', err)
      this.isRunning = false
      this._teardownWhisperAudio()
      this.setStatus(SPEECH_STATUS.ERROR)
      this.onError(
        err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Please allow mic access.'
          : `Unable to capture microphone audio (${err.message}).`
      )
    }
  }

  _teardownWhisperAudio() {
    if (this.processorNode) {
      try {
        this.processorNode.onaudioprocess = null
        this.processorNode.disconnect()
      } catch { /* ignore */ }
      this.processorNode = null
    }
    if (this.sourceNode) {
      try { this.sourceNode.disconnect() } catch { /* ignore */ }
      this.sourceNode = null
    }
    if (this.muteGainNode) {
      try { this.muteGainNode.disconnect() } catch { /* ignore */ }
      this.muteGainNode = null
    }
    if (this.audioContext) {
      try { this.audioContext.close() } catch { /* ignore */ }
      this.audioContext = null
    }
    if (this.whisperStream && this.ownsWhisperStream) {
      this.whisperStream.getTracks().forEach(t => t.stop())
    }
    this.whisperStream = null
    this.ownsWhisperStream = false
  }

  stop() {
    this.isRunning = false
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.recognition) {
      try { this.recognition.abort() } catch { /* ignore */ }
      this.recognition = null
    }
    this._teardownWhisperAudio()
    this.setStatus(SPEECH_STATUS.IDLE)
  }

  destroy() {
    this.stop()
    if (this.whisperWorker) {
      this.whisperWorker.terminate()
      this.whisperWorker = null
      this.whisperReady = false
    }
    this.pendingJobs.clear()
  }
}

export default SpeechRecognitionService
