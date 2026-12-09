/**
 * Landmark Normalizer for SignBridge Hand Tracking
 * Normalizes MediaPipe 3D hand landmarks to be translation & scale invariant.
 */

/**
 * Normalizes landmarks for a single hand (21 landmarks x 3 coords = 63 floats)
 * @param {Array<{x: number, y: number, z: number}>} landmarks 
 * @returns {Array<number>} 63 normalized float values
 */
export function normalizeSingleHand(landmarks) {
  if (!landmarks || landmarks.length !== 21) {
    return new Array(63).fill(0)
  }

  // 1. Translation: Move wrist (index 0) to origin (0,0,0)
  const wrist = landmarks[0]
  const translated = landmarks.map(lm => ({
    x: lm.x - wrist.x,
    y: lm.y - wrist.y,
    z: (lm.z || 0) - (wrist.z || 0)
  }))

  // 2. Scale: Find maximum distance from wrist to normalize scale
  let maxDist = 0
  for (let i = 0; i < translated.length; i++) {
    const dist = Math.sqrt(
      translated[i].x ** 2 + 
      translated[i].y ** 2 + 
      translated[i].z ** 2
    )
    if (dist > maxDist) maxDist = dist
  }

  // Avoid division by zero
  if (maxDist === 0) maxDist = 1

  // 3. Flatten into array of [x0, y0, z0, x1, y1, z1, ...]
  const normalized = []
  for (let i = 0; i < translated.length; i++) {
    normalized.push(
      translated[i].x / maxDist,
      translated[i].y / maxDist,
      translated[i].z / maxDist
    )
  }

  return normalized
}

/**
 * Normalizes landmarks for 1 or 2 hands.
 * @param {Array<Array<{x: number, y: number, z: number}>>} multiHandLandmarks 
 * @returns {Array<number>} 63 (1 hand) or 126 (2 hands) float values
 */
export function normalizeMultiHandLandmarks(multiHandLandmarks) {
  if (!multiHandLandmarks || multiHandLandmarks.length === 0) {
    return []
  }

  // Hand 1 normalization (63 values)
  const hand1 = normalizeSingleHand(multiHandLandmarks[0])

  // Hand 2 normalization if present (63 values), otherwise empty or zero-padded if required by 2-hand model
  if (multiHandLandmarks.length >= 2) {
    const hand2 = normalizeSingleHand(multiHandLandmarks[1])
    return [...hand1, ...hand2] // 126 values
  }

  return hand1 // 63 values
}
