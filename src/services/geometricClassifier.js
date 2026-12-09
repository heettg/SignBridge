/**
 * GeometricClassifier.js
 * Rule-based ASL sign recognition using MediaPipe hand landmarks.
 *
 * Core principles:
 * 1. Clean feature extraction: scale-invariant finger extension, curl, spread, and direction.
 * 2. Realistic motion thresholds: natural hand tremor must NOT trigger motion gestures.
 * 3. Specificity ordering: multi-feature gestures evaluated first, basic letters/numbers as stable fallbacks.
 *
 * Landmark map:
 *   0  = Wrist
 *   1–4  = Thumb  (CMC → MCP → IP → Tip)
 *   5–8  = Index  (MCP → PIP → DIP → Tip)
 *   9–12 = Middle (MCP → PIP → DIP → Tip)
 *  13–16 = Ring   (MCP → PIP → DIP → Tip)
 *  17–20 = Pinky  (MCP → PIP → DIP → Tip)
 */

function d2(a, b) {
  if (!a || !b) return 0
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
}

function extractFeatures(lm) {
  if (!lm || lm.length < 21) return null

  const palmWidth = d2(lm[5], lm[17]) || 0.15
  const pw = palmWidth
  const wrist = lm[0]

  // Finger extension (checks distance from wrist and knuckle)
  const isExt = (tipIdx, pipIdx, mcpIdx) => {
    const dWristTip = d2(lm[tipIdx], wrist)
    const dWristPip = d2(lm[pipIdx], wrist)
    const dMcpTip   = d2(lm[tipIdx], lm[mcpIdx])
    const dMcpPip   = d2(lm[pipIdx], lm[mcpIdx])
    return (dWristTip > dWristPip * 1.05 && dMcpTip > dMcpPip * 1.08)
        || (lm[tipIdx].y < lm[pipIdx].y - pw * 0.1)
  }

  const indexExt  = isExt(8,  6,  5)
  const middleExt = isExt(12, 10, 9)
  const ringExt   = isExt(16, 14, 13)
  const pinkyExt  = isExt(20, 18, 17)

  // Thumb analysis
  const thumbExt      = d2(lm[4], lm[5]) > pw * 0.70 && d2(lm[4], lm[2]) > pw * 0.45
  const thumbUp       = lm[4].y < lm[5].y - pw * 0.25 && lm[4].y < lm[2].y - pw * 0.20
  const thumbDown     = lm[4].y > lm[0].y + pw * 0.20 && lm[4].y > lm[5].y
  const thumbOverFist = !thumbExt && lm[4].y > lm[5].y - pw * 0.15

  // Curl depth (positive = curled towards palm)
  const idxCurl   = (d2(lm[6],  wrist) - d2(lm[8],  wrist)) / pw
  const midCurl   = (d2(lm[10], wrist) - d2(lm[12], wrist)) / pw

  // Fingertip to thumb distances
  const idxThm  = d2(lm[8],  lm[4]) / pw
  const midThm  = d2(lm[12], lm[4]) / pw

  // Spread between index and middle
  const knuckleDist  = d2(lm[5], lm[9]) || 0.04
  const fingerSpread = d2(lm[8], lm[12]) / knuckleDist

  // Directional vectors of index finger
  const idxDx = (lm[8].x - lm[5].x) / pw
  const idxDy = (lm[8].y - lm[5].y) / pw
  const idxLateral = Math.abs(idxDx)
  const idxVertical = Math.abs(idxDy)

  const idxPointingUp    = lm[8].y < lm[5].y - pw * 0.40 && idxVertical > idxLateral * 1.1
  const idxPointingDown  = lm[8].y > lm[5].y + pw * 0.40 && idxVertical > idxLateral * 1.1
  const idxPointingLeft  = idxDx < -0.45 && idxLateral > idxVertical * 0.9
  const idxPointingRight = idxDx > 0.45 && idxLateral > idxVertical * 0.9
  const idxSideways      = idxLateral > idxVertical * 0.85

  // Compound handshapes
  const allDown      = !indexExt && !middleExt && !ringExt && !pinkyExt
  const allFourExt   = indexExt && middleExt && ringExt && pinkyExt
  const isOpen5      = allFourExt && thumbExt
  const isFlatHand   = allFourExt && !thumbExt
  const isVHand      = indexExt && middleExt && !ringExt && !pinkyExt && !thumbExt
  const isLHand      = indexExt && !middleExt && !ringExt && !pinkyExt && thumbExt
  const isYHand      = !indexExt && !middleExt && !ringExt && pinkyExt && thumbExt
  const isIHand      = !indexExt && !middleExt && !ringExt && pinkyExt && !thumbExt
  const isWHand      = indexExt && middleExt && ringExt && !pinkyExt
  const isIndexOnly  = indexExt && !middleExt && !ringExt && !pinkyExt && !thumbExt
  const isPinch      = idxThm < 0.45 && midThm < 0.45 && !ringExt && !pinkyExt
  const isCHand      = !allDown && thumbExt && idxThm > 0.45 && idxThm < 1.1 && (idxCurl > 0.05 || midCurl > 0.05)

  // V-fingers hooked down
  const vCurledDown = isVHand && lm[8].y > lm[6].y && lm[12].y > lm[10].y

  return {
    indexExt, middleExt, ringExt, pinkyExt,
    thumbExt, thumbUp, thumbDown, thumbOverFist,
    idxCurl, midCurl, idxThm, midThm,
    fingerSpread,
    idxPointingUp, idxPointingDown, idxPointingLeft, idxPointingRight, idxSideways,
    allDown, allFourExt, isOpen5, isFlatHand,
    isVHand, isLHand, isYHand, isIHand, isWHand, isIndexOnly,
    isPinch, isCHand, vCurledDown,
    pw
  }
}

/**
 * Robust temporal trajectory analysis with realistic amplitude thresholds.
 * Natural hand jitter (< 0.002 variance) will NOT trigger motion flags.
 */
function analyzeMotion(history) {
  if (!history || history.length < 6) {
    return { isWaving: false, isNodding: false, isCircling: false }
  }

  const xs = history.map(h => h.x)
  const ys = history.map(h => h.y)
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length
  const varX  = xs.reduce((a, b) => a + (b - meanX) ** 2, 0) / xs.length
  const varY  = ys.reduce((a, b) => a + (b - meanY) ** 2, 0) / ys.length

  let reversalsX = 0, reversalsY = 0
  for (let i = 2; i < history.length; i++) {
    const dx1 = history[i - 1].x - history[i - 2].x
    const dx2 = history[i].x     - history[i - 1].x
    if (Math.sign(dx1) !== Math.sign(dx2) && Math.abs(dx1) > 0.008 && Math.abs(dx2) > 0.008) {
      reversalsX++
    }

    const dy1 = history[i - 1].y - history[i - 2].y
    const dy2 = history[i].y     - history[i - 1].y
    if (Math.sign(dy1) !== Math.sign(dy2) && Math.abs(dy1) > 0.008 && Math.abs(dy2) > 0.008) {
      reversalsY++
    }
  }

  // Realistic movement thresholds: deliberate movement is 4x-10x greater than jitter
  const isWaving   = varX > 0.0025 && reversalsX >= 2
  const isNodding  = varY > 0.0025 && reversalsY >= 2
  const isCircling = varX > 0.0018 && varY > 0.0018 && (reversalsX >= 1 && reversalsY >= 1)

  return { isWaving, isNodding, isCircling }
}

export class GeometricClassifier {
  classify(multiHandLandmarks, history = []) {
    if (!multiHandLandmarks?.length) return null
    const lm = multiHandLandmarks[0]
    if (!lm || lm.length < 21) return null

    const f = extractFeatures(lm)
    if (!f) return null

    const motion = analyzeMotion(history)
    const lm2 = multiHandLandmarks[1]?.length >= 21 ? multiHandLandmarks[1] : null
    const f2 = lm2 ? extractFeatures(lm2) : null

    return this._match(lm, f, motion, lm2, f2)
  }

  _match(lm, f, motion, lm2, f2) {
    const {
      indexExt, middleExt, ringExt, pinkyExt,
      thumbExt, thumbUp, thumbDown, thumbOverFist,
      idxCurl, midCurl, idxThm, midThm,
      fingerSpread,
      idxPointingUp, idxPointingDown, idxPointingLeft, idxPointingRight, idxSideways,
      allDown, allFourExt, isOpen5, isFlatHand,
      isVHand, isLHand, isYHand, isIHand, isWHand, isIndexOnly,
      isPinch, isCHand, vCurledDown,
      pw
    } = f

    // ─────────────────────────────────────────────────────────────────────────
    // 1. TWO-HAND SIGNS (Only when both hands are visible)
    // ─────────────────────────────────────────────────────────────────────────
    if (lm2 && f2) {
      const handDist = d2(lm[0], lm2[0])

      // HELP: Thumbs-up resting on top of flat open palm
      if ((thumbUp && allDown && f2.isFlatHand) || (f2.thumbUp && f2.allDown && isFlatHand)) {
        return { label: 'HELP', type: 'word', confidence: 0.95 }
      }

      // BIG: Hands spread far apart
      if (handDist > 0.45 && (isOpen5 || isLHand) && (f2.isOpen5 || f2.isLHand)) {
        return { label: 'BIG', type: 'word', confidence: 0.94 }
      }

      // SMALL: Two hands facing each other closely
      if (handDist < 0.22 && handDist > 0.04 && !allDown && !f2.allDown) {
        return { label: 'SMALL', type: 'word', confidence: 0.92 }
      }

      // STAND: One hand V-fingers standing down onto opposite flat palm
      if ((isVHand && idxPointingDown && f2.isFlatHand) || (f2.isVHand && f2.idxPointingDown && isFlatHand)) {
        return { label: 'STAND', type: 'word', confidence: 0.95 }
      }

      // WORK: Two fists tapping together
      if (allDown && f2.allDown && handDist < 0.24 && !thumbUp && !f2.thumbUp) {
        return { label: 'WORK', type: 'word', confidence: 0.92 }
      }

      // SCHOOL: Two flat hands clapping horizontally
      if (isFlatHand && f2.isFlatHand && handDist < 0.24) {
        return { label: 'SCHOOL', type: 'word', confidence: 0.93 }
      }

      // WHAT: Both hands open palms up shrugging side-to-side
      if ((isOpen5 || isFlatHand) && (f2.isOpen5 || f2.isFlatHand) && motion.isWaving) {
        return { label: 'WHAT', type: 'word', confidence: 0.93 }
      }

      // COLD: Two fists shivering together
      if (allDown && f2.allDown && motion.isWaving) {
        return { label: 'COLD', type: 'word', confidence: 0.92 }
      }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 2. DELIBERATE MOTION SIGNS (Requires intentional movement)
    // ─────────────────────────────────────────────────────────────────────────

    // BYE / HELLO WAVE: Open hand waving side to side
    if (isOpen5 && motion.isWaving) {
      return { label: 'BYE', type: 'word', confidence: 0.95 }
    }

    // YES: Fist deliberately nodding up and down
    if (allDown && !thumbUp && !thumbDown && motion.isNodding) {
      return { label: 'YES', type: 'word', confidence: 0.94 }
    }

    // SORRY: Fist deliberately circling on chest
    if (allDown && !thumbUp && !thumbDown && motion.isCircling) {
      return { label: 'SORRY', type: 'word', confidence: 0.93 }
    }

    // PLEASE: Flat hand circling on chest
    if (isFlatHand && motion.isCircling) {
      return { label: 'PLEASE', type: 'word', confidence: 0.92 }
    }

    // HAPPY: Flat hand brushing upward on chest
    if (isFlatHand && motion.isNodding) {
      return { label: 'HAPPY', type: 'word', confidence: 0.92 }
    }

    // WHERE: Index finger wagging side to side
    if (isIndexOnly && idxPointingUp && motion.isWaving) {
      return { label: 'WHERE', type: 'word', confidence: 0.94 }
    }

    // WHEN: Index finger moving in circular path
    if (isIndexOnly && motion.isCircling) {
      return { label: 'WHEN', type: 'word', confidence: 0.91 }
    }

    // REPEAT: V-hand rotating in circle
    if (isVHand && motion.isCircling) {
      return { label: 'REPEAT', type: 'word', confidence: 0.91 }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 3. DISTINCTIVE GESTURE WORDS
    // ─────────────────────────────────────────────────────────────────────────

    // I LOVE YOU (ILY): Thumb + Index + Pinky extended
    if (indexExt && !middleExt && !ringExt && pinkyExt && thumbExt) {
      return { label: 'I LOVE YOU', type: 'word', confidence: 0.96 }
    }

    // GOOD / THUMBS UP: Closed fist with thumb pointing straight up
    if (allDown && thumbUp && thumbExt) {
      return { label: 'GOOD', type: 'word', confidence: 0.95 }
    }

    // BAD / THUMBS DOWN: Closed fist with thumb pointing down below wrist
    if (allDown && thumbDown && thumbExt) {
      return { label: 'BAD', type: 'word', confidence: 0.94 }
    }

    // NO: Index + Middle tips pinched down to thumb (beak closing)
    if (!ringExt && !pinkyExt && idxThm < 0.45 && midThm < 0.45) {
      return { label: 'NO', type: 'word', confidence: 0.94 }
    }

    // WATER: "W" handshape (Index, Middle, Ring up)
    if (isWHand && !thumbExt) {
      return { label: 'WATER', type: 'word', confidence: 0.93 }
    }

    // EAT / FOOD: Pinch (all fingertips touching thumb tip)
    if (isPinch) {
      return { label: 'EAT', type: 'word', confidence: 0.92 }
    }

    // DRINK: "C" shape hand (cup shape)
    if (isCHand && lm[4].y < lm[0].y) {
      return { label: 'DRINK', type: 'word', confidence: 0.91 }
    }

    // STOP: Open flat palm held facing camera (4 fingers together)
    if (isFlatHand && !motion.isCircling && !motion.isNodding && !motion.isWaving) {
      return { label: 'STOP', type: 'word', confidence: 0.92 }
    }

    // HELLO: Open 5 hand held steady
    if (isOpen5 && !motion.isWaving) {
      return { label: 'HELLO', type: 'word', confidence: 0.94 }
    }

    // SIT: Two fingers hooked downward
    if (vCurledDown) {
      return { label: 'SIT', type: 'word', confidence: 0.92 }
    }

    // STAND (Single hand): Two fingers pointing straight down like legs
    if (isVHand && idxPointingDown) {
      return { label: 'STAND', type: 'word', confidence: 0.93 }
    }

    // SMALL: Index and thumb pinching a tiny gap
    if (indexExt && thumbExt && !middleExt && !ringExt && !pinkyExt && d2(lm[4], lm[8]) < pw * 0.35) {
      return { label: 'SMALL', type: 'word', confidence: 0.92 }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 4. DIRECTIONAL & POINTING SIGNS
    // ─────────────────────────────────────────────────────────────────────────
    if (isIndexOnly) {
      if (idxPointingDown) {
        return { label: 'DOWN', type: 'word', confidence: 0.93 }
      }
      if (idxPointingLeft) {
        return { label: 'LEFT', type: 'word', confidence: 0.93 }
      }
      if (idxPointingRight) {
        return { label: 'RIGHT', type: 'word', confidence: 0.93 }
      }
      if (idxPointingUp) {
        return { label: '1', type: 'number', confidence: 0.92 }
      }
      if (idxSideways) {
        return { label: 'G', type: 'alphabet', confidence: 0.88 }
      }
      // Pointing towards camera / chest
      return { label: 'YOU', type: 'word', confidence: 0.90 }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 5. STABLE ASL ALPHABET & NUMBERS
    // ─────────────────────────────────────────────────────────────────────────

    // L: Index up + Thumb out
    if (isLHand) {
      return { label: 'L', type: 'alphabet', confidence: 0.94 }
    }

    // Y: Pinky + Thumb out ("hang loose")
    if (isYHand) {
      return { label: 'Y', type: 'alphabet', confidence: 0.93 }
    }

    // I: Pinky only
    if (isIHand) {
      return { label: 'I', type: 'alphabet', confidence: 0.93 }
    }

    // 3: Thumb + Index + Middle (counting 3)
    if (indexExt && middleExt && !ringExt && !pinkyExt && thumbExt) {
      return { label: '3', type: 'number', confidence: 0.91 }
    }

    // V (Peace / 2) vs U
    if (isVHand) {
      return fingerSpread > 1.35
        ? { label: 'V', type: 'alphabet', confidence: 0.92 }
        : { label: 'U', type: 'alphabet', confidence: 0.89 }
    }

    // F / OK: Index touches thumb, 3 fingers up
    if (!indexExt && middleExt && ringExt && pinkyExt && idxThm < 0.50) {
      return { label: 'OK', type: 'word', confidence: 0.92 }
    }

    // Fist Alphabet Signs
    if (allDown) {
      // O: Fingertips touch thumb in a circle
      if (idxThm < 0.42 && midThm < 0.52 && idxCurl < 0.22) {
        return { label: 'O', type: 'alphabet', confidence: 0.88 }
      }

      // S: Tight fist, thumb wrapped across the front of fingers
      if (thumbOverFist && idxCurl > 0.08) {
        return { label: 'S', type: 'alphabet', confidence: 0.88 }
      }

      // A: Fist with thumb resting alongside index finger
      if (!thumbOverFist && !thumbUp && !thumbDown && d2(lm[4], lm[5]) < pw * 0.75 && lm[4].y < lm[6].y) {
        return { label: 'A', type: 'alphabet', confidence: 0.88 }
      }
    }

    return null
  }
}

export default GeometricClassifier
