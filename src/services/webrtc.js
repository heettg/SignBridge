import socket from './socket'

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
}

export class WebRTCManager {
  constructor(options = {}) {
    this.roomId = options.roomId || ''
    this.onRemoteStream = options.onRemoteStream || (() => {})
    this.onError = options.onError || (() => {})

    this.peerConnection = null
    this.localStream = null
    this.remoteStream = new MediaStream()
    this.peerSocketId = null
    this.iceCandidatesBuffer = []
  }

  /**
   * Acquires camera and microphone MediaStream.
   * If camera is busy in another browser (NotReadableError) and audio was also
   * requested, falls back to audio-only so call audio & speech still work.
   */
  async getUserMedia(constraints = { video: true, audio: true }) {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia(constraints)
      if (this.peerConnection) {
        this.addLocalTracks()
      }
      return { stream: this.localStream, error: null }
    } catch (err) {
      console.error('[WebRTC] getUserMedia Error:', err)

      // Camera might be exclusively locked by another browser (e.g. Chrome + Edge on same PC)
      if (
        constraints.video &&
        constraints.audio &&
        (err.name === 'NotReadableError' || err.name === 'AbortError' || err.name === 'NotFoundError' || err.name === 'OverconstrainedError')
      ) {
        try {
          console.warn('[WebRTC] Video acquisition failed, retrying audio-only...')
          this.localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: true })
          if (this.peerConnection) {
            this.addLocalTracks()
          }
          this.onError({
            type: 'CAMERA_UNAVAILABLE_AUDIO_ONLY',
            isWarning: true,
            message: 'Camera is busy or unavailable in this browser — connected with microphone audio only.'
          })
          return { stream: this.localStream, error: null, audioOnly: true }
        } catch (audioErr) {
          console.error('[WebRTC] Audio-only fallback also failed:', audioErr)
        }
      }

      let errorType = 'CAMERA_ERROR'
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        errorType = 'PERMISSION_DENIED'
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        errorType = 'DEVICE_NOT_FOUND'
      }
      this.onError({ type: errorType, message: err.message || 'Media stream permission error' })
      return { stream: null, error: errorType }
    }
  }

  /**
   * Adds local tracks to RTCPeerConnection if available
   */
  addLocalTracks() {
    if (!this.peerConnection || !this.localStream) return
    const senders = this.peerConnection.getSenders()
    this.localStream.getTracks().forEach(track => {
      const exists = senders.some(s => s.track && s.track.kind === track.kind)
      if (!exists) {
        console.log(`[WebRTC] Adding local ${track.kind} track to peerConnection`)
        this.peerConnection.addTrack(track, this.localStream)
      }
    })
  }

  /**
   * Initializes RTCPeerConnection and sets up signaling event handlers
   */
  initPeerConnection() {
    if (this.peerConnection) return

    console.log('[WebRTC] Creating RTCPeerConnection...')
    this.peerConnection = new RTCPeerConnection(ICE_SERVERS)

    // Add local tracks to peer connection
    this.addLocalTracks()

    // Remote track listener
    this.peerConnection.ontrack = (event) => {
      console.log('[WebRTC] Remote track received:', event.track.kind)
      if (event.streams && event.streams[0]) {
        this.onRemoteStream(event.streams[0])
      } else {
        this.remoteStream.addTrack(event.track)
        this.onRemoteStream(this.remoteStream)
      }
    }

    // ICE Candidate handler
    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('ice-candidate', {
          roomId: this.roomId,
          candidate: event.candidate,
          targetSocketId: this.peerSocketId
        })
      }
    }

    this.peerConnection.onconnectionstatechange = () => {
      console.log('[WebRTC] Connection State:', this.peerConnection.connectionState)
    }
  }

  /**
   * Processes buffered ICE candidates after setRemoteDescription
   */
  async flushIceCandidates() {
    if (!this.peerConnection || !this.peerConnection.remoteDescription) return
    while (this.iceCandidatesBuffer.length > 0) {
      const candidate = this.iceCandidatesBuffer.shift()
      try {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate))
        console.log('[WebRTC] Added buffered ICE candidate')
      } catch (err) {
        console.warn('[WebRTC] Error adding buffered ICE candidate:', err)
      }
    }
  }

  /**
   * User A creates and sends Offer
   */
  async createOffer(targetSocketId = null) {
    this.peerSocketId = targetSocketId
    this.initPeerConnection()
    this.addLocalTracks()

    try {
      const offer = await this.peerConnection.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true
      })
      await this.peerConnection.setLocalDescription(offer)

      console.log('[WebRTC] Sending offer to target:', targetSocketId)
      socket.emit('offer', {
        roomId: this.roomId,
        offer,
        targetSocketId
      })
    } catch (err) {
      console.error('[WebRTC] Error creating offer:', err)
      this.onError({ type: 'WEBRTC_ERROR', message: 'Failed to create offer' })
    }
  }

  /**
   * User B receives Offer and sends Answer
   */
  async handleOffer(offer, senderSocketId) {
    this.peerSocketId = senderSocketId
    this.initPeerConnection()
    this.addLocalTracks()

    try {
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(offer))
      await this.flushIceCandidates()

      const answer = await this.peerConnection.createAnswer()
      await this.peerConnection.setLocalDescription(answer)

      console.log('[WebRTC] Sending answer to:', senderSocketId)
      socket.emit('answer', {
        roomId: this.roomId,
        answer,
        targetSocketId: senderSocketId
      })
    } catch (err) {
      console.error('[WebRTC] Error handling offer:', err)
      this.onError({ type: 'WEBRTC_ERROR', message: 'Failed to handle offer' })
    }
  }

  /**
   * User A receives Answer from User B
   */
  async handleAnswer(answer) {
    try {
      if (this.peerConnection && this.peerConnection.signalingState !== 'stable') {
        await this.peerConnection.setRemoteDescription(new RTCSessionDescription(answer))
        await this.flushIceCandidates()
        console.log('[WebRTC] Remote description set (Answer)')
      }
    } catch (err) {
      console.error('[WebRTC] Error handling answer:', err)
    }
  }

  /**
   * Handles incoming ICE candidate
   */
  async handleIceCandidate(candidate) {
    if (!candidate) return
    try {
      if (this.peerConnection && this.peerConnection.remoteDescription) {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate))
      } else {
        this.iceCandidatesBuffer.push(candidate)
      }
    } catch (err) {
      console.error('[WebRTC] Error adding ICE candidate:', err)
    }
  }

  /**
   * Toggles local audio track
   */
  toggleAudio(enabled) {
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach(track => {
        track.enabled = enabled
      })
    }
  }

  /**
   * Toggles local video track
   */
  toggleVideo(enabled) {
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach(track => {
        track.enabled = enabled
      })
    }
  }

  /**
   * Cleans up media stream and peer connection
   */
  cleanup() {
    this.iceCandidatesBuffer = []
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => track.stop())
      this.localStream = null
    }
    if (this.peerConnection) {
      this.peerConnection.close()
      this.peerConnection = null
    }
  }
}

export default WebRTCManager
