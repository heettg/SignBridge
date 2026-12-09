import labelsConfig from './labels.json'
import { normalizeMultiHandLandmarks } from './landmarkNormalizer'
import { PredictionStabilizer } from './predictionStabilizer'
import { GeometricClassifier } from './geometricClassifier'

export const RECOGNITION_STATUS = {
  IDLE: 'IDLE',
  INITIALIZING: 'INITIALIZING',
  TRACKING: 'TRACKING',
  RECOGNIZING: 'RECOGNIZING',
  RECOGNIZED: 'RECOGNIZED',
  LOW_CONFIDENCE: 'LOW_CONFIDENCE',
  ERROR: 'ERROR'
}

export class RecognitionService {
  constructor(options = {}) {
    this.status = RECOGNITION_STATUS.IDLE
    this.onStatusChange = options.onStatusChange || (() => {})
    this.onRecognition = options.onRecognition || (() => {})
    this.onTrackingUpdate = options.onTrackingUpdate || (() => {})
    // Fires every frame with the raw (un-stabilized) prediction — useful for live UI feedback
    this.onRawPrediction = options.onRawPrediction || (() => {})

    // Configuration flags
    this.isMockMode = import.meta.env.VITE_MOCK_RECOGNITION === 'true' || options.mockMode === true
    this.minConfidence = options.minConfidence || 0.72  // permissive — stabilizer enforces final quality
    this.sequenceLength = options.sequenceLength || 20

    // Whether this session is using mock mode (publicly readable for UI banners)
    this.isDemo = this.isMockMode

    // Geometric (rule-based) classifier — used when no TF.js model is available
    this.geoClassifier = new GeometricClassifier()

    // Flag set to true once initialize() has fully completed.
    // processFrame skips frames until this is true OR handsDetector is ready.
    this.initialized = false

    // Sequence buffer for temporal motion gestures
    this.sequenceBuffer = []
    
    // Stabilizer instance — lower thresholds for real-world usability
    this.stabilizer = new PredictionStabilizer({
      stabilityFrames: options.stabilityFrames || 3,    // was 5 — 3 consecutive frames is enough
      minConfidence: this.minConfidence,
      cooldownMs: options.cooldownMs || 500             // was 800ms — faster repeat
    })

    // Canvas for image processing
    this.offscreenCanvas = document.createElement('canvas')
    this.offscreenCtx = this.offscreenCanvas.getContext('2d')

    // Models & detectors
    this.handsDetector = null
    this.tfModel = null
    this.isRunning = false
    this.animFrameId = null
    this.videoElement = null
    this.frameCount = 0

    // All supported labels list
    this.allLabels = [
      ...labelsConfig.alphabet.map(l => ({ label: l, type: 'alphabet' })),
      ...labelsConfig.numbers.map(l => ({ label: l, type: 'number' })),
      ...labelsConfig.words.map(l => ({ label: l, type: 'word' }))
    ]
  }

  setStatus(newStatus) {
    if (this.status !== newStatus) {
      this.status = newStatus
      this.onStatusChange(this.status)
    }
  }

  /**
   * Initializes MediaPipe Hands & optionally TensorFlow.js gesture model
   */
  async initialize() {
    this.setStatus(RECOGNITION_STATUS.INITIALIZING)
    try {
      // 1. Try initializing MediaPipe Hands
      if (typeof window !== 'undefined') {
        const mpHands = await import('@mediapipe/hands')
        // In Vite / ESM bundles, Hands constructor is located on default or named export or window
        const HandsClass = mpHands.Hands || mpHands.default?.Hands || window.Hands
        if (!HandsClass) {
          throw new Error('Hands constructor not found on @mediapipe/hands module')
        }

        // Try local WASM first (hosted in public/mediapipe/hands/)
        try {
          this.handsDetector = new HandsClass({
            locateFile: (file) => `/mediapipe/hands/${file}`
          })
          this.handsDetector.setOptions({
            maxNumHands: 2,              // Track up to 2 hands for two-handed ASL signs
            modelComplexity: 0,          // 0 = lite model, faster inference
            minDetectionConfidence: 0.4, // permissive — better recall
            minTrackingConfidence: 0.4
          })
          this.handsDetector.onResults((results) => this.handleResults(results))
          await this.handsDetector.initialize()
          console.log('[RecognitionService] MediaPipe Hands loaded from local assets')
        } catch (localErr) {
          console.warn('[RecognitionService] Local assets load error, trying CDN fallback:', localErr)
          this.handsDetector = new HandsClass({
            locateFile: (file) =>
              `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`
          })
          this.handsDetector.setOptions({
            maxNumHands: 2,
            modelComplexity: 0,
            minDetectionConfidence: 0.4,
            minTrackingConfidence: 0.4
          })
          this.handsDetector.onResults((results) => this.handleResults(results))
          await this.handsDetector.initialize()
          console.log('[RecognitionService] MediaPipe Hands loaded from CDN')
        }
      }
    } catch (err) {
      console.warn('[RecognitionService] MediaPipe Hands initialization error:', err.message)
    }

    // 2. Load TensorFlow.js Model if available
    if (!this.isMockMode && typeof window !== 'undefined') {
      try {
        const tf = await import('@tensorflow/tfjs')
        const modelPath = import.meta.env.VITE_MODEL_PATH || '/model/model.json'
        this.tfModel = await tf.loadLayersModel(modelPath)
        console.log('[RecognitionService] TensorFlow.js model loaded')
      } catch {
        // No model file present — fall back to geometric (rule-based) classifier.
        // This is NOT mock mode; results come from real hand geometry.
        console.info('[RecognitionService] No TF.js model found at VITE_MODEL_PATH. Using geometric classifier instead.')
      }
    }

    console.log(`[RecognitionService] Ready. Mode: ${
      this.isMockMode ? '⚠️  MOCK/DEMO (captions are simulated)'
      : this.tfModel   ? '✅ TF.JS MODEL'
                       : '✅ GEOMETRIC CLASSIFIER (rule-based ASL)'
    }`)
    if (this.isMockMode) {
      console.warn('[RecognitionService] MOCK MODE is active. Set VITE_MOCK_RECOGNITION=false to enable real sign recognition.')
      this.isDemo = true
    }
    this.initialized = true
    this.setStatus(RECOGNITION_STATUS.IDLE)
    return true
  }

  /**
   * Starts the frame capture loop.
   * Idempotent: safe to call multiple times — only one loop ever runs.
   */
  start(videoElement) {
    if (!videoElement) return
    this.videoElement = videoElement  // Always update the ref

    if (this.isRunning) return        // Guard: don't start a second concurrent loop

    this.isRunning = true
    this.setStatus(RECOGNITION_STATUS.TRACKING)
    this.isProcessingFrame = false

    const processFrame = async () => {
      if (!this.isRunning) return
      this.frameCount++

      if (this.videoElement &&
          this.videoElement.readyState >= 2 &&
          this.videoElement.videoWidth > 0 &&
          !this.isProcessingFrame) {
        this.isProcessingFrame = true
        try {
          if (this.handsDetector) {
            await this.handsDetector.send({ image: this.videoElement })
          }
        } catch (e) {
          console.warn('[RecognitionService] Frame error:', e.message)
        } finally {
          this.isProcessingFrame = false
        }
      }

      if (this.isRunning) {
        this.animFrameId = requestAnimationFrame(processFrame)
      }
    }

    processFrame()
  }

  /**
   * Stops frame processing loop
   */
  stop() {
    this.isRunning = false
    this.isProcessingFrame = false
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId)
      this.animFrameId = null
    }
    this.sequenceBuffer = []
    this.stabilizer.reset()
    this.setStatus(RECOGNITION_STATUS.IDLE)
  }

  /**
   * MediaPipe / Frame Results Callback
   */
  handleResults(results) {
    const multiHandLandmarks = results?.multiHandLandmarks || []
    const hasHands = multiHandLandmarks.length > 0

    this.onTrackingUpdate({
      hasHands,
      handCount: multiHandLandmarks.length,
      landmarks: multiHandLandmarks
    })

    if (!hasHands) {
      this.setStatus(RECOGNITION_STATUS.TRACKING)
      this.wristHistory = []
      this.stabilizer.onHandLost()  // clear streak and allow fresh gesture when hand re-enters
      this.onRawPrediction(null)  // clear live UI indicator
      return
    }

    const firstHand = multiHandLandmarks[0]
    if (firstHand && firstHand[0]) {
      if (!this.wristHistory) this.wristHistory = []
      this.wristHistory.push({ x: firstHand[0].x, y: firstHand[0].y, time: Date.now() })
      if (this.wristHistory.length > 15) {
        this.wristHistory.shift()
      }
    }

    this.setStatus(RECOGNITION_STATUS.RECOGNIZING)

    // Normalize 3D hand landmarks
    const normalizedLandmarks = normalizeMultiHandLandmarks(multiHandLandmarks)

    // Append to temporal sequence buffer
    this.sequenceBuffer.push(normalizedLandmarks)
    if (this.sequenceBuffer.length > this.sequenceLength) {
      this.sequenceBuffer.shift()
    }

    let rawPrediction = null

    if (this.isMockMode || !this.tfModel) {
      rawPrediction = this.isMockMode
        ? this.generateMockPrediction(multiHandLandmarks)  // Demo/test mode
        : this.geoClassifier.classify(multiHandLandmarks, this.wristHistory)   // Real geometric & motion classification
    } else {
      rawPrediction = this.predictWithTfModel(normalizedLandmarks)
    }

    // Fire raw prediction for live UI feedback (before stabilization)
    this.onRawPrediction(rawPrediction)

    if (!rawPrediction || rawPrediction.confidence < this.minConfidence) {
      this.setStatus(RECOGNITION_STATUS.LOW_CONFIDENCE)
      this.stabilizer.reset()  // clear history — unrecognized pose breaks streak
      return
    }

    // Pass through prediction stabilizer
    const stabilized = this.stabilizer.process(rawPrediction)

    if (stabilized) {
      this.setStatus(RECOGNITION_STATUS.RECOGNIZED)
      this.onRecognition({
        ...stabilized,
        mode: this.isMockMode ? 'MOCK RECOGNITION' : 'REAL MODEL RECOGNITION'
      })
    }
  }

  /**
   * Predicts gesture using loaded TensorFlow.js model
   */
  predictWithTfModel(normalizedLandmarks) {
    if (!this.tfModel) return null
    try {
      const tf = window.tf
      if (!tf) return null

      const inputTensor = tf.tensor2d([normalizedLandmarks])
      const predictionTensor = this.tfModel.predict(inputTensor)
      const probabilities = predictionTensor.dataSync()

      let maxIdx = 0
      let maxProb = probabilities[0]
      for (let i = 1; i < probabilities.length; i++) {
        if (probabilities[i] > maxProb) {
          maxProb = probabilities[i]
          maxIdx = i
        }
      }

      inputTensor.dispose()
      predictionTensor.dispose()

      const item = this.allLabels[maxIdx] || { label: 'UNKNOWN', type: 'gesture' }

      if (maxProb < this.minConfidence) {
        return { label: null, confidence: maxProb, status: 'LOW_CONFIDENCE' }
      }

      return {
        label: item.label,
        confidence: maxProb,
        type: item.type
      }
    } catch (err) {
      console.error('[RecognitionService] TF.js Inference error:', err)
      return null
    }
  }

  /**
   * Generates mock predictions for development & pipeline testing.
   * Uses a slow-changing window (frameCount / 300) so the same label
   * persists for ~10 seconds before switching — preventing rapid random captions.
   */
  generateMockPrediction(multiHandLandmarks) {
    if (!multiHandLandmarks || multiHandLandmarks.length === 0) return null

    const firstLm = multiHandLandmarks[0][8] || multiHandLandmarks[0][0]
    // Divide frameCount by 300 so the label only changes every ~10 seconds at 30fps
    const hashVal = Math.abs(Math.floor((firstLm.x * 100) + (firstLm.y * 50) + Math.floor(this.frameCount / 300)))
    
    const testCandidates = [
      { label: 'HELLO', type: 'word', confidence: 0.94 },
      { label: 'A', type: 'alphabet', confidence: 0.97 },
      { label: 'THANK YOU', type: 'word', confidence: 0.91 },
      { label: 'B', type: 'alphabet', confidence: 0.95 },
      { label: 'YES', type: 'word', confidence: 0.89 },
      { label: '1', type: 'number', confidence: 0.96 },
      { label: 'WELCOME', type: 'word', confidence: 0.93 },
      { label: 'GOOD', type: 'word', confidence: 0.92 }
    ]

    return testCandidates[hashVal % testCandidates.length]
  }
}

export default RecognitionService
