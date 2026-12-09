/**
 * Prediction Stabilizer for SignBridge Gesture Recognition
 * Filters out frame-by-frame noise, enforcing confidence thresholds,
 * consecutive frame agreement, and cooldown periods.
 */

export class PredictionStabilizer {
  constructor(options = {}) {
    this.stabilityFrames = options.stabilityFrames || 3
    this.minConfidence = options.minConfidence || 0.72

    this.history = []
    this.currentEmittedLabel = null
    this.lastEmittedTime = 0
    this.unrecognizedFrames = 0
  }

  /**
   * Resets internal history buffer.
   */
  reset() {
    this.history = []
  }

  /**
   * Called when hand leaves the camera frame.
   */
  onHandLost() {
    this.history = []
    this.currentEmittedLabel = null
    this.unrecognizedFrames = 0
  }

  /**
   * Evaluates a single frame prediction.
   * @param {{ label: string|null, confidence: number, type?: string }} prediction 
   * @returns {{ label: string, confidence: number, type: string, isStable: boolean } | null}
   */
  process(prediction) {
    if (!prediction || !prediction.label || prediction.confidence < this.minConfidence) {
      this.history = []
      this.unrecognizedFrames++
      // If hand is neutral or relaxed for at least 8 frames (~250ms),
      // allow the same gesture to be signed again
      if (this.unrecognizedFrames > 8) {
        this.currentEmittedLabel = null
      }
      return null
    }

    this.unrecognizedFrames = 0
    const now = Date.now()

    this.history.push(prediction)
    if (this.history.length > this.stabilityFrames) {
      this.history.shift()
    }

    // Must have enough consecutive frames
    if (this.history.length < this.stabilityFrames) {
      return null
    }

    // Check if all predictions in history agree on the same label
    const firstLabel = this.history[0].label
    const isStable = this.history.every(item => item.label === firstLabel)

    if (!isStable) {
      this.history = []
      return null
    }

    // If user continues to hold the SAME gesture that was already recognized:
    // DO NOT re-emit every 500ms! Keep it held and static.
    if (firstLabel === this.currentEmittedLabel) {
      return null
    }

    const avgConfidence = this.history.reduce((sum, item) => sum + item.confidence, 0) / this.history.length
    const gestureType = this.history[0].type || 'gesture'

    this.currentEmittedLabel = firstLabel
    this.lastEmittedTime = now
    this.history = []  // Reset buffer after emission

    return {
      label: firstLabel,
      text: firstLabel,
      confidence: Math.round(avgConfidence * 100) / 100,
      type: gestureType,
      isStable: true
    }
  }
}

export default PredictionStabilizer
