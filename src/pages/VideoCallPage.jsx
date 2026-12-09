import React, { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { 
  PhoneOff, Mic, MicOff, Video, VideoOff, Settings, 
  Captions, Layers, MessageSquare, Send, X, ScanFace,
  AlertCircle, CheckCircle2, RadioTower
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { Input } from '../components/ui/Input'
import { Modal } from '../components/ui/Modal'

import socket from '../services/socket'
import WebRTCManager from '../services/webrtc'
import RecognitionService, { RECOGNITION_STATUS } from '../services/recognition.service'
import SpeechRecognitionService, { SPEECH_STATUS, SPEECH_ENGINE } from '../services/speechRecognition.service'

export function VideoCallPage() {
  const { roomId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const normalizedRoomId = (roomId || '').toUpperCase()

  // Resolve display name: from router state → sessionStorage → localStorage → fallback
  const [myDisplayName] = useState(() => {
    return (
      location.state?.displayName ||
      sessionStorage.getItem('signbridge_display_name') ||
      localStorage.getItem('signbridge_display_name') ||
      'Participant'
    ).trim()
  })

  // Ensure display name is persisted across reloads
  useEffect(() => {
    if (myDisplayName) {
      sessionStorage.setItem('signbridge_display_name', myDisplayName)
      localStorage.setItem('signbridge_display_name', myDisplayName)
    }
  }, [myDisplayName])

  // Video Element Refs
  const localVideoRef = useRef(null)
  const remoteVideoRef = useRef(null)

  // Manager & Service Refs
  const webrtcManagerRef = useRef(null)
  const recognitionServiceRef = useRef(null)
  const captionClearTimer = useRef(null)  // auto-clear timer for captions

  // UI & Panels State
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [activeRightPanel, setActiveRightPanel] = useState('chat')
  
  // Call Controls State
  const [isMicOn, setIsMicOn] = useState(true)
  const [isVideoOn, setIsVideoOn] = useState(true)
  const [showCaptions, setShowCaptions] = useState(true)

  // Participants & Media Status
  const [remoteStreamActive, setRemoteStreamActive] = useState(false)
  const [participants, setParticipants] = useState([])
  const [remoteUser, setRemoteUser] = useState(null)
  const [mediaError, setMediaError] = useState(null)

  // Recognition Pipeline State
  const [recStatus, setRecStatus] = useState(RECOGNITION_STATUS.IDLE)
  const [activeGesture, setActiveGesture] = useState(null)
  const [liveCaption, setLiveCaption] = useState(null)
  const [rawPrediction, setRawPrediction] = useState(null)  // per-frame, pre-stabilization

  // Transcript & Chat State
  const [transcript, setTranscript] = useState([])
  const [chatInput, setChatInput] = useState("")
  const [messages, setMessages] = useState([])

  // Speech-to-Text State
  const [isSpeechOn, setIsSpeechOn] = useState(false)
  const [speechStatus, setSpeechStatus] = useState(SPEECH_STATUS.IDLE)
  const [speechEngine, setSpeechEngine] = useState(SPEECH_ENGINE.NATIVE)
  const [speechLang, setSpeechLang] = useState('en-IN') // 'en-IN' (English) or 'hi-IN' (Hindi)
  const [speechProgress, setSpeechProgress] = useState(null)
  const [speechError, setSpeechError] = useState(null)
  const [remoteSpeechCaption, setRemoteSpeechCaption] = useState(null) // speech caption from the remote user
  const [speechInterim, setSpeechInterim] = useState('')               // live interim text while we are speaking
  const speechServiceRef = useRef(null)
  const speechClearTimer = useRef(null)
  const speechLangRef = useRef('en-IN')

  // Accessibility Settings State
  const [highContrast, setHighContrast] = useState(false)
  const [largeText, setLargeText] = useState(false)
  const [isDemoMode, setIsDemoMode] = useState(false)

  // =========================================================================
  // 1. WebRTC & Socket Connection Lifecycle
  // =========================================================================
  useEffect(() => {
    let isMounted = true

    // Initialize WebRTC Manager
    const webrtc = new WebRTCManager({
      roomId: normalizedRoomId,
      onRemoteStream: (stream) => {
        console.log('[VideoCallPage] Remote stream attached')
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = stream
          remoteVideoRef.current.play().catch(e => console.warn('[VideoCallPage] Remote play:', e))
          setRemoteStreamActive(true)
        }
      },
      onError: (err) => {
        console.error('[VideoCallPage] WebRTC Error:', err)
        setMediaError(err.message || 'Media stream error')
      }
    })
    webrtcManagerRef.current = webrtc

    // Acquire Local Camera & Microphone
    webrtc.getUserMedia({ video: true, audio: true }).then(({ stream, error, audioOnly }) => {
      if (!isMounted) return
      if (error) {
        setMediaError('Camera/Microphone access denied or unavailable.')
      } else if (stream) {
        if (speechServiceRef.current) {
          speechServiceRef.current.setAudioStream(stream)
        }
        if (audioOnly) {
          setIsVideoOn(false)
        } else if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream
          localVideoRef.current.play().catch(() => {})
        }
      }
    })

    // Socket Event Handlers
    const handleRoomJoined = (data) => {
      console.log('[Socket] room-joined:', data)
      if (data.participants) {
        setParticipants(data.participants)
        const peer = data.participants.find(p => p.socketId !== socket.id)
        if (peer) setRemoteUser(peer)
      }
      if (data.transcript) {
        setTranscript(data.transcript)
      }
      socket.emit('participant-ready', { roomId: normalizedRoomId })
    }

    const handleParticipantJoined = (data) => {
      console.log('[Socket] participant-joined:', data)
      if (data.participants) {
        setParticipants(data.participants)
        const peer = data.participants.find(p => p.socketId !== socket.id)
        if (peer) setRemoteUser(peer)
      }
      // Room Creator initiates offer to newly joined participant
      if (webrtcManagerRef.current && data.participantId) {
        webrtcManagerRef.current.createOffer(data.participantId)
      }
    }

    const handleParticipantReady = ({ participantId }) => {
      console.log('[Socket] participant-ready from:', participantId)
      if (webrtcManagerRef.current && participantId !== socket.id) {
        webrtcManagerRef.current.createOffer(participantId)
      }
    }

    const handleOffer = ({ offer, senderSocketId }) => {
      console.log('[Socket] Received offer from:', senderSocketId)
      if (webrtcManagerRef.current) {
        webrtcManagerRef.current.handleOffer(offer, senderSocketId)
      }
    }

    const handleAnswer = ({ answer }) => {
      console.log('[Socket] Received answer')
      if (webrtcManagerRef.current) {
        webrtcManagerRef.current.handleAnswer(answer)
      }
    }

    const handleIceCandidate = ({ candidate }) => {
      if (webrtcManagerRef.current && candidate) {
        webrtcManagerRef.current.handleIceCandidate(candidate)
      }
    }

    const handleCaptionUpdate = (captionData) => {
      console.log('[Socket] caption-update:', captionData)
      // Only apply socket captions from OTHER participants.
      // Our own captions are set immediately in onRecognition (no roundtrip needed).
      if (captionData.speakerId && captionData.speakerId !== socket.id) {
        setLiveCaption(captionData)
        setActiveGesture({
          label: captionData.text,
          confidence: captionData.confidence,
          type: captionData.type || 'gesture'
        })
        // Auto-clear remote caption after 4 seconds
        if (captionClearTimer.current) clearTimeout(captionClearTimer.current)
        captionClearTimer.current = setTimeout(() => {
          setLiveCaption(null)
          setActiveGesture(null)
        }, 4000)
      }
    }

    const handleTranscriptUpdate = (data) => {
      if (data && data.transcript) {
        setTranscript(data.transcript)
      }
    }

    const handleChatMessage = (msg) => {
      setMessages(prev => [...prev, msg])
    }

    const handleParticipantLeft = (data) => {
      console.log('[Socket] participant-left:', data)
      setRemoteUser(null)
      setRemoteStreamActive(false)
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = null
      }
    }

    const handleCallEnded = () => {
      navigate('/')
    }

    // Register listeners
    socket.on('room-joined', handleRoomJoined)
    socket.on('participant-joined', handleParticipantJoined)
    socket.on('participant-ready', handleParticipantReady)
    socket.on('offer', handleOffer)
    socket.on('answer', handleAnswer)
    socket.on('ice-candidate', handleIceCandidate)
    socket.on('caption-update', handleCaptionUpdate)
    socket.on('transcript-update', handleTranscriptUpdate)
    socket.on('chat-message', handleChatMessage)
    socket.on('participant-left', handleParticipantLeft)
    socket.on('call-ended', handleCallEnded)

    // Join room
    socket.emit('join-room', { roomId: normalizedRoomId, displayName: myDisplayName })

    // Cleanup on unmount
    return () => {
      isMounted = false
      socket.off('room-joined', handleRoomJoined)
      socket.off('participant-joined', handleParticipantJoined)
      socket.off('participant-ready', handleParticipantReady)
      socket.off('offer', handleOffer)
      socket.off('answer', handleAnswer)
      socket.off('ice-candidate', handleIceCandidate)
      socket.off('caption-update', handleCaptionUpdate)
      socket.off('transcript-update', handleTranscriptUpdate)
      socket.off('chat-message', handleChatMessage)
      socket.off('participant-left', handleParticipantLeft)
      socket.off('call-ended', handleCallEnded)

      socket.emit('leave-room', { roomId: normalizedRoomId })
      if (webrtcManagerRef.current) {
        webrtcManagerRef.current.cleanup()
      }
    }
  }, [normalizedRoomId, navigate, myDisplayName])

  // =========================================================================
  // 2. Hand Tracking & Recognition Pipeline Lifecycle
  // =========================================================================
  useEffect(() => {
    const recognition = new RecognitionService({
      onStatusChange: (status) => setRecStatus(status),
      onRawPrediction: (pred) => {
        setRawPrediction(pred)
        setActiveGesture(prev => {
          if (prev && pred && pred.label !== prev.label) {
            return null
          }
          return prev
        })
      },
      onRecognition: (result) => {
        console.log('[RecognitionService] Recognized:', result)
        setActiveGesture(result)

        // Only update id when label changes to avoid re-triggering popup animation
        setLiveCaption(prev => {
          if (prev && prev.text === result.label) {
            return { ...prev, confidence: result.confidence }
          }
          return {
            id: Date.now(),
            speakerId: socket.id,
            text: result.label,
            confidence: result.confidence,
            type: result.type
          }
        })

        // Auto-clear caption after 3.5 seconds of no new sign
        if (captionClearTimer.current) clearTimeout(captionClearTimer.current)
        captionClearTimer.current = setTimeout(() => {
          setLiveCaption(null)
          setActiveGesture(null)
        }, 3500)

        // Broadcast caption update over Socket.IO to room (for other participants)
        socket.emit('caption-update', {
          roomId: normalizedRoomId,
          text: result.label,
          label: result.label,
          confidence: result.confidence,
          type: result.type
        })
      }
    })

    recognitionServiceRef.current = recognition

    recognition.initialize().then(() => {
      // Demo-mode flag is set after initialization completes.
      // The frame loop is started by the video element's onLoadedData event.
      setIsDemoMode(recognition.isDemo === true)
    })

    return () => {
      recognition.stop()
      if (captionClearTimer.current) clearTimeout(captionClearTimer.current)
    }
  }, [normalizedRoomId])

  // =========================================================================
  // 3. Speech-to-Text Pipeline
  // =========================================================================
  useEffect(() => {
    speechLangRef.current = speechLang
  }, [speechLang])

  useEffect(() => {
    // Register incoming remote speech captions
    const handleSpeechCaption = (data) => {
      if (!data || !data.text) return
      // Skip own echo when already displayed optimistically on local client
      if (data.speakerId && data.speakerId === socket.id) return
      setRemoteSpeechCaption(data)
      setSpeechInterim('')
      if (speechClearTimer.current) clearTimeout(speechClearTimer.current)
      if (data.isFinal) {
        speechClearTimer.current = setTimeout(() => setRemoteSpeechCaption(null), 5000)
      }
    }

    socket.on('speech-caption', handleSpeechCaption)
    return () => {
      socket.off('speech-caption', handleSpeechCaption)
      if (speechClearTimer.current) clearTimeout(speechClearTimer.current)
    }
  }, [])

  useEffect(() => {
    // Create the speech service ONCE on mount. Language changes are handled
    // via setLanguage() without destroying/recreating the service.
    const service = new SpeechRecognitionService({
      lang: speechLangRef.current,
      onStatusChange: (s) => {
        setSpeechStatus(s)
        if (s === SPEECH_STATUS.LISTENING) {
          setSpeechProgress(null)
          setSpeechError(null)
        } else if (s === SPEECH_STATUS.ERROR || s === SPEECH_STATUS.UNSUPPORTED || s === SPEECH_STATUS.IDLE) {
          setIsSpeechOn(false)
          setSpeechProgress(null)
        }
      },
      onEngineChange: (eng) => setSpeechEngine(eng),
      onProgress: (info) => setSpeechProgress(info),
      onError: (msg) => {
        setSpeechError(msg)
        setSpeechInterim('')
        setIsSpeechOn(false)
      },
      onInterim: (text) => {
        setSpeechInterim(text)
      },
      onTranscript: ({ text, lang }) => {
        setSpeechInterim('')
        const activeLang = lang || speechLangRef.current
        const speechData = {
          id: Date.now() + Math.random().toString(36).substring(2, 5),
          speakerId: socket.id,
          displayName: myDisplayName,
          text,
          lang: activeLang,
          isFinal: true,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        }
        // Show immediately to local speaker for instant feedback
        setRemoteSpeechCaption(speechData)
        if (speechClearTimer.current) clearTimeout(speechClearTimer.current)
        speechClearTimer.current = setTimeout(() => setRemoteSpeechCaption(null), 5000)

        // Emit to server so remote peer sees caption and room transcript is updated
        socket.emit('speech-caption', {
          roomId: normalizedRoomId,
          text,
          lang: activeLang,
          isFinal: true
        })
      }
    })

    // Attach existing WebRTC local stream if already acquired
    if (webrtcManagerRef.current?.localStream) {
      service.setAudioStream(webrtcManagerRef.current.localStream)
    }
    speechServiceRef.current = service

    return () => {
      service.destroy()
      speechServiceRef.current = null
      if (speechClearTimer.current) clearTimeout(speechClearTimer.current)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // =========================================================================
  // 3. User Controls Handlers
  // =========================================================================
  const toggleMic = () => {
    const nextState = !isMicOn
    setIsMicOn(nextState)
    if (webrtcManagerRef.current) {
      webrtcManagerRef.current.toggleAudio(nextState)
    }
  }

  const toggleVideo = () => {
    const nextState = !isVideoOn
    setIsVideoOn(nextState)
    if (webrtcManagerRef.current) {
      webrtcManagerRef.current.toggleVideo(nextState)
    }
  }

  const handleEndCall = () => {
    socket.emit('call-ended', { roomId: normalizedRoomId })
    if (webrtcManagerRef.current) {
      webrtcManagerRef.current.cleanup()
    }
    if (recognitionServiceRef.current) {
      recognitionServiceRef.current.stop()
    }
    if (speechServiceRef.current) {
      speechServiceRef.current.destroy()
    }
    navigate('/')
  }

  const toggleSpeechLanguage = () => {
    const nextLang = speechLang === 'hi-IN' ? 'en-IN' : 'hi-IN'
    setSpeechLang(nextLang)
    // setLanguage() handles restarting the engine transparently if currently running
    if (speechServiceRef.current) {
      speechServiceRef.current.setLanguage(nextLang)
    }
  }

  const toggleSpeech = () => {
    if (!speechServiceRef.current) return
    if (isSpeechOn) {
      speechServiceRef.current.stop()
      setSpeechInterim('')
      setSpeechProgress(null)
      setIsSpeechOn(false)
    } else {
      setSpeechError(null)
      if (webrtcManagerRef.current?.localStream) {
        speechServiceRef.current.setAudioStream(webrtcManagerRef.current.localStream)
      }
      // Sync language in case user changed it before starting
      speechServiceRef.current.setLanguage(speechLang)
      const started = speechServiceRef.current.start()
      if (started) setIsSpeechOn(true)
    }
  }

  const handleSendMessage = (e) => {
    e.preventDefault()
    if (!chatInput.trim()) return
    
    socket.emit('chat-message', {
      roomId: normalizedRoomId,
      text: chatInput.trim()
    })

    setChatInput("")
  }

  const togglePanel = (panel) => {
    setActiveRightPanel(activeRightPanel === panel ? null : panel)
  }

  // Format Status Label for Badge
  const getStatusBadge = () => {
    switch (recStatus) {
      case RECOGNITION_STATUS.TRACKING:
        return <Badge variant="secondary"><ScanFace className="w-3 h-3 mr-1" /> Tracking Hands...</Badge>
      case RECOGNITION_STATUS.RECOGNIZING:
        return <Badge variant="warning"><ScanFace className="w-3 h-3 mr-1" /> Analyzing Sign...</Badge>
      case RECOGNITION_STATUS.RECOGNIZED:
        return <Badge variant="success" className="animate-pulse"><CheckCircle2 className="w-3 h-3 mr-1" /> Recognition Active</Badge>
      case RECOGNITION_STATUS.LOW_CONFIDENCE:
        return <Badge variant="outline" className="text-amber-400 border-amber-400/30">Low Confidence</Badge>
      case RECOGNITION_STATUS.ERROR:
        return <Badge variant="destructive">Model Unavailable</Badge>
      default:
        return <Badge variant="secondary">Initializing AI...</Badge>
    }
  }

  return (
    <div className={`h-screen flex flex-col bg-background overflow-hidden ${highContrast ? 'contrast-125' : ''}`}>
      {/* Top Banner */}
      <div className="h-14 flex items-center justify-between px-6 bg-surface z-10 border-b border-white/5">
        <div className="flex items-center gap-3">
          <Badge variant="secondary">Room: {normalizedRoomId} ({participants.length}/2)</Badge>
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            {remoteUser ? 'Encrypted Call Active' : 'Waiting for Peer to Join...'}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-white/10 border border-white/15 px-3.5 py-1.5 rounded-full shadow-inner">
            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-primary to-accent flex items-center justify-center text-xs font-bold text-white uppercase shadow-sm">
              {myDisplayName[0]?.toUpperCase() || 'U'}
            </div>
            <span className="text-xs font-semibold text-white tracking-wide">
              {myDisplayName} <span className="text-emerald-400 font-medium text-[11px]">(You)</span>
            </span>
          </div>
          {showCaptions && getStatusBadge()}
        </div>
      </div>

      {mediaError && (
        <div className="bg-red-500/20 text-red-300 text-xs px-4 py-2 border-b border-red-500/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            <span>{mediaError}</span>
          </div>
          <button onClick={() => setMediaError(null)} className="text-white hover:underline text-xs">Dismiss</button>
        </div>
      )}

      {speechError && (
        <div className="bg-red-500/20 text-red-300 text-xs px-4 py-2 border-b border-red-500/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            <span><strong>Voice Recognition:</strong> {speechError}</span>
          </div>
          <button onClick={() => setSpeechError(null)} className="text-white hover:underline text-xs">Dismiss</button>
        </div>
      )}

      {isDemoMode && (
        <div className="bg-amber-500/15 text-amber-300 text-xs px-4 py-2 border-b border-amber-500/20 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              <strong>Demo Mode Active:</strong> Sign language captions are <em>simulated</em> (VITE_MOCK_RECOGNITION=true).
              Set it to <code className="bg-black/30 px-1 rounded font-mono">false</code> to use the real geometric classifier.
            </span>
          </div>
          <span className="ml-4 shrink-0 font-semibold tracking-wide uppercase text-[10px] bg-amber-500/20 border border-amber-500/30 rounded px-2 py-0.5">Simulated</span>
        </div>
      )}

      <div className="flex-1 flex overflow-hidden p-4 gap-4 relative">
        {/* Main Video Area */}
        <div className="flex-1 relative rounded-3xl overflow-hidden bg-slate-950 shadow-2xl flex flex-col">
          {/* Remote User (Large Screen) */}
          <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-[#111827] flex items-center justify-center overflow-hidden">
            <video 
              ref={remoteVideoRef} 
              autoPlay 
              playsInline 
              className={`w-full h-full object-cover ${remoteStreamActive ? 'block' : 'hidden'}`}
            />
            {!remoteStreamActive && (
              <div className="text-white/20 flex flex-col items-center">
                <Video className="w-24 h-24 mb-4 opacity-50" />
                <p className="text-xl font-medium tracking-wide">
                  {remoteUser ? 'Connecting Remote Video...' : 'Remote User Waiting...'}
                </p>
                <p className="text-sm text-textMuted mt-2">Share Room Code: <span className="font-mono text-primary font-bold">{normalizedRoomId}</span></p>
              </div>
            )}
          </div>

          {/* User Nametag Overlay */}
          <div className="absolute top-4 left-4 glass-panel px-3.5 py-2 rounded-xl flex items-center gap-2.5 z-10 border border-white/10 shadow-lg">
            {remoteUser ? (
              <>
                <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-sm font-bold text-white shadow-sm">
                  {(remoteUser.displayName || 'P')[0].toUpperCase()}
                </div>
                <div className="flex flex-col">
                  <span className="font-semibold text-sm text-white leading-tight">
                    {remoteUser.displayName || 'Peer User'}
                  </span>
                  <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block animate-pulse"></span> Connected
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-sm font-bold text-white/60">
                  ?
                </div>
                <div className="flex flex-col">
                  <span className="font-medium text-sm text-white/80 leading-tight">
                    Waiting for Peer to Join...
                  </span>
                  <span className="text-[10px] text-textMuted font-mono">
                    Room Code: <span className="text-primary font-bold">{normalizedRoomId}</span>
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Sign Recognition Indicator (Top Right Overlay) */}
          {showCaptions && (rawPrediction || activeGesture) && (() => {
            const currentItem = (rawPrediction && activeGesture && rawPrediction.label !== activeGesture.label)
              ? rawPrediction
              : (activeGesture || rawPrediction)
            const isLocked = Boolean(activeGesture && (!rawPrediction || activeGesture.label === rawPrediction.label))
            return (
              <AnimatePresence mode="wait">
                <motion.div 
                  key={isLocked ? `locked-${currentItem?.label}` : `reading-${currentItem?.label}`}
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  className={`absolute top-4 right-4 glass-panel px-4 py-2 rounded-xl flex flex-col items-end z-10 ${
                    isLocked
                      ? 'border-primary/40 bg-primary/15'
                      : 'border-amber-400/20 bg-amber-400/5'
                  }`}
                >
                  <div className={`text-xs font-medium tracking-wider uppercase mb-1 ${
                    isLocked ? 'text-primary' : 'text-amber-400/70'
                  }`}>
                    {isLocked ? '✓ Locked In' : 'Reading…'}
                  </div>
                  <div className="font-bold text-2xl text-white">
                    {currentItem?.label}
                  </div>
                  <div className="w-full bg-black/40 h-1 mt-2 rounded-full overflow-hidden">
                    <div 
                      className={`h-full transition-all duration-150 ${
                        isLocked ? 'bg-primary' : 'bg-amber-400/60'
                      }`}
                      style={{ width: `${Math.round(((currentItem)?.confidence || 0) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-white/40 mt-1">
                    {Math.round(((currentItem)?.confidence || 0) * 100)}% confidence
                  </span>
                </motion.div>
              </AnimatePresence>
            )
          })()}

          {/* Local User PIP (Mirrored Selfie Camera) */}
          <motion.div 
            drag
            dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
            className="absolute bottom-28 right-4 w-48 aspect-[3/4] sm:w-64 sm:aspect-video rounded-2xl overflow-hidden glass-panel-light z-20 cursor-move border-2 border-white/20 shadow-2xl bg-slate-900"
          >
            <video 
              ref={localVideoRef} 
              autoPlay 
              playsInline 
              muted 
              style={{ transform: 'scaleX(-1)' }}
              onLoadedData={() => {
                if (recognitionServiceRef.current && localVideoRef.current) {
                  recognitionServiceRef.current.start(localVideoRef.current)
                }
              }}
              className={`w-full h-full object-cover ${isVideoOn ? 'block' : 'hidden'}`}
            />
            {!isVideoOn && (
              <div className="w-full h-full bg-slate-900 flex flex-col items-center justify-center relative gap-2">
                <div className="w-16 h-16 rounded-full bg-slate-800 border border-white/10 flex items-center justify-center text-xl font-bold text-white shadow-lg">
                  {myDisplayName[0]?.toUpperCase() || 'M'}
                </div>
                <span className="text-xs font-medium text-white/80">{myDisplayName} (You)</span>
              </div>
            )}
            {!isMicOn && (
              <div className="absolute top-2 right-2 bg-red-500 rounded-full p-1 border-2 border-slate-800">
                <MicOff className="w-3 h-3 text-white" />
              </div>
            )}
            <div className="absolute bottom-2.5 left-2.5 glass-panel px-2.5 py-1 rounded-lg text-xs font-medium text-white flex items-center gap-1.5 shadow-lg backdrop-blur-md border border-white/10">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span>{myDisplayName}</span>
              <span className="text-white/60 text-[10px] uppercase tracking-wider font-semibold">(You)</span>
            </div>
          </motion.div>

          {/* Caption Area — stacked: speech (top) and sign (bottom) */}
          {showCaptions && (
            <div className="absolute bottom-20 w-full flex flex-col items-center gap-2 px-6 z-10 left-0 pointer-events-none">

              {/* Remote Speech Caption (only shown to the listener / deaf user) */}
              <AnimatePresence mode="wait">
                {remoteSpeechCaption && (
                  <motion.div
                    key={`speech-${remoteSpeechCaption.id || 'caption'}`}
                    initial={{ opacity: 0, y: 10, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.18 }}
                    className="w-full max-w-2xl"
                  >
                    <div className="bg-sky-950/90 backdrop-blur-md rounded-2xl px-6 py-3.5 text-center border border-sky-400/30 shadow-2xl shadow-black/50">
                      <div className="flex items-center justify-center gap-2 mb-1.5">
                        <RadioTower className="w-3.5 h-3.5 text-sky-400 animate-pulse" />
                        <span className="text-sky-300 text-xs font-semibold uppercase tracking-widest">
                          {remoteSpeechCaption.speakerId === socket.id ? `${myDisplayName} (You)` : (remoteSpeechCaption.displayName || remoteUser?.displayName || 'Peer')} · Voice Caption
                        </span>
                        <span className="text-sky-400/40 text-xs">•</span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full tracking-wider border ${
                          remoteSpeechCaption.lang?.startsWith('hi')
                            ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                            : 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                        }`}>
                          {remoteSpeechCaption.lang?.startsWith('hi') ? '🇮🇳 हिन्दी (Hindi)' : '🌐 English'}
                        </span>
                      </div>
                      <p className={`text-white font-semibold tracking-wide ${
                        largeText ? 'text-3xl lg:text-4xl' : 'text-xl lg:text-2xl'
                      } ${!remoteSpeechCaption.isFinal ? 'opacity-70 italic' : ''}`}>
                        {remoteSpeechCaption.text}
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Loading Local Whisper AI Fallback Notice */}
              <AnimatePresence mode="wait">
                {isSpeechOn && speechStatus === SPEECH_STATUS.LOADING && (
                  <motion.div
                    key="speech-loading"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="w-full max-w-2xl"
                  >
                    <div className="bg-sky-950/75 backdrop-blur-md rounded-xl px-5 py-2.5 text-center border border-sky-400/30 shadow-lg">
                      <div className="flex items-center justify-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
                        <span className="text-sky-200 text-xs font-medium">
                          {speechProgress?.message || 'Loading Offline Speech AI for this browser…'}
                          {typeof speechProgress?.progress === 'number' && speechProgress.progress > 0 && speechProgress.progress < 100
                            ? ` (${speechProgress.progress}%)`
                            : ''}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* My own interim speech preview (only shown to myself while I speak) */}
              <AnimatePresence mode="wait">
                {isSpeechOn && speechInterim && (
                  <motion.div
                    key="my-interim"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="w-full max-w-2xl"
                  >
                    <div className="bg-sky-950/60 backdrop-blur-sm rounded-xl px-5 py-2.5 text-center border border-sky-400/20 shadow-lg">
                      <div className="flex items-center justify-center gap-2 mb-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse"></span>
                        <span className="text-sky-300/80 text-[10px] font-semibold uppercase tracking-widest">
                          You · Speaking ({speechLang.startsWith('hi') ? '🇮🇳 हिन्दी Hindi' : '🌐 English'})
                          {speechEngine === SPEECH_ENGINE.WHISPER ? ' · Local AI' : ''}
                        </span>
                      </div>
                      <p className="text-white/80 text-base italic font-medium">"{speechInterim}…"</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Sign Language Caption */}
              <AnimatePresence mode="wait">
                {liveCaption ? (
                  <motion.div
                    key={`${liveCaption.speakerId || 'self'}-${liveCaption.text}`}
                    initial={{ opacity: 0, y: 12, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -8, scale: 0.97 }}
                    transition={{ duration: 0.2 }}
                    className="w-full max-w-2xl"
                  >
                    <div className="bg-black/75 backdrop-blur-md rounded-2xl px-6 py-4 text-center border border-primary/20 shadow-2xl shadow-black/50">
                      <div className="flex items-center justify-center gap-2 mb-1">
                        <ScanFace className="w-3 h-3 text-primary" />
                        <span className="text-primary text-xs font-semibold uppercase tracking-widest">
                          {liveCaption.speakerId === socket.id ? `${myDisplayName} (You)` : (remoteUser?.displayName || 'Peer')} · Sign
                        </span>
                        <span className="text-white/30 text-xs">•</span>
                        <span className="text-white/40 text-[10px] font-mono">
                          {Math.round((liveCaption.confidence || 0.9) * 100)}%
                        </span>
                      </div>
                      <p className={`text-white font-semibold tracking-wide ${
                        largeText ? 'text-3xl lg:text-4xl' : 'text-xl lg:text-2xl'
                      }`}>
                        {liveCaption.text}
                      </p>
                    </div>
                  </motion.div>
                ) : (
                  !remoteSpeechCaption && (
                    <motion.div
                      key="idle"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="w-full max-w-2xl"
                    >
                      <div className="bg-black/30 backdrop-blur-sm rounded-2xl px-6 py-3 text-center border border-white/5">
                        <p className="text-white/25 text-sm font-medium tracking-wide">
                          Sign or speech captions will appear here…
                        </p>
                      </div>
                    </motion.div>
                  )
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Bottom Control Bar */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 glass-panel-light rounded-2xl p-2 flex items-center gap-2 z-30">
            <button 
              onClick={toggleMic}
              className={`w-12 h-12 rounded-xl flex items-center justify-center transition-colors ${!isMicOn ? 'bg-red-500/20 text-red-500 hover:bg-red-500/30' : 'bg-white/10 hover:bg-white/20 text-white'}`}
              title={isMicOn ? "Mute Microphone" : "Unmute Microphone"}
            >
              {isMicOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>
            <button 
              onClick={toggleVideo}
              className={`w-12 h-12 rounded-xl flex items-center justify-center transition-colors ${!isVideoOn ? 'bg-red-500/20 text-red-500 hover:bg-red-500/30' : 'bg-white/10 hover:bg-white/20 text-white'}`}
              title={isVideoOn ? "Turn Camera Off" : "Turn Camera On"}
            >
              {isVideoOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </button>

            <div className="w-px h-8 bg-white/10 mx-2" />

            <button 
              onClick={() => setShowCaptions(!showCaptions)}
              className={`w-12 h-12 rounded-xl flex items-center justify-center transition-colors ${showCaptions ? 'bg-primary/20 text-primary border border-primary/30' : 'bg-white/10 hover:bg-white/20 text-white'}`}
              title="Toggle Live Subtitles"
            >
              <Captions className="w-5 h-5" />
            </button>

            {/* Speech-to-text toggle & Language Selector */}
            <div className="flex items-center gap-1.5 bg-white/5 p-1 rounded-2xl border border-white/10">
              <button 
                onClick={toggleSpeech}
                className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all ${
                  speechStatus === SPEECH_STATUS.UNSUPPORTED
                    ? 'opacity-30 cursor-not-allowed bg-white/5 text-white/30'
                    : speechStatus === SPEECH_STATUS.LOADING
                      ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40 animate-pulse'
                      : isSpeechOn
                        ? 'bg-sky-500/30 text-sky-300 border border-sky-400/50 shadow-md shadow-sky-500/20'
                        : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
                title={
                  speechStatus === SPEECH_STATUS.LOADING
                    ? 'Loading Local Speech AI...'
                    : isSpeechOn
                      ? `Stop Speech Captions (${speechEngine === SPEECH_ENGINE.WHISPER ? 'Local Whisper AI' : 'Browser Speech'})`
                      : 'Start Speech Captions'
                }
                disabled={speechStatus === SPEECH_STATUS.UNSUPPORTED}
              >
                <RadioTower className={`w-5 h-5 ${isSpeechOn ? 'animate-pulse' : ''}`} />
              </button>

              <button
                onClick={toggleSpeechLanguage}
                className={`h-11 px-2.5 sm:px-3 rounded-xl flex items-center gap-1.5 text-xs font-bold transition-all border ${
                  speechLang === 'hi-IN'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-400/40 hover:bg-amber-500/30'
                    : 'bg-sky-500/20 text-sky-200 border-sky-400/40 hover:bg-sky-500/30'
                }`}
                title={`Speech Language: ${speechLang === 'hi-IN' ? 'Hindi (हिन्दी)' : 'English'}. Click to switch.`}
              >
                <span>{speechLang === 'hi-IN' ? '🇮🇳 हिन्दी' : '🌐 EN'}</span>
              </button>
            </div>
            
            <button 
              onClick={() => setIsSettingsOpen(true)}
              className="w-12 h-12 rounded-xl flex items-center justify-center bg-white/10 hover:bg-white/20 text-white transition-colors"
              title="Accessibility Settings"
            >
              <Settings className="w-5 h-5" />
            </button>

            <div className="w-px h-8 bg-white/10 mx-2" />

            <button 
              onClick={() => togglePanel('chat')}
              className={`w-12 h-12 rounded-xl flex items-center justify-center transition-colors ${activeRightPanel === 'chat' ? 'bg-white/20 text-white' : 'bg-white/10 hover:bg-white/20 text-textMuted'}`}
              title="Toggle Chat"
            >
              <MessageSquare className="w-5 h-5" />
            </button>
            <button 
              onClick={() => togglePanel('transcript')}
              className={`w-12 h-12 rounded-xl flex items-center justify-center transition-colors hidden sm:flex ${activeRightPanel === 'transcript' ? 'bg-white/20 text-white' : 'bg-white/10 hover:bg-white/20 text-textMuted'}`}
              title="Toggle Live Transcript"
            >
              <Layers className="w-5 h-5" />
            </button>

            <div className="w-px h-8 bg-white/10 mx-2" />

            <button 
              onClick={handleEndCall}
              className="px-6 h-12 rounded-xl flex items-center justify-center bg-red-600 hover:bg-red-700 text-white font-medium transition-colors shadow-lg shadow-red-900/50"
            >
              <PhoneOff className="w-5 h-5 mr-2" /> End Call
            </button>
          </div>
        </div>

        {/* Right Panel (Chat / Transcript) */}
        <AnimatePresence>
          {activeRightPanel && (
            <motion.div 
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 340, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              className="hidden md:flex flex-col glass-panel rounded-3xl overflow-hidden shadow-2xl relative border-white/5"
            >
              <div className="p-4 border-b border-white/10 flex items-center justify-between bg-white/5">
                <h3 className="font-semibold text-lg flex items-center gap-2 text-white">
                  {activeRightPanel === 'chat' ? <MessageSquare className="w-5 h-5 text-primary" /> : <Layers className="w-5 h-5 text-accent" />}
                  {activeRightPanel === 'chat' ? 'Room Chat' : 'Live Transcript'}
                </h3>
                <button onClick={() => setActiveRightPanel(null)} className="text-textMuted hover:text-white transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {activeRightPanel === 'chat' && messages.map(msg => (
                  <div key={msg.id} className={`flex flex-col ${msg.senderId === socket.id ? 'items-end' : 'items-start'}`}>
                    <span className="text-xs text-textMuted mb-1">
                      {msg.senderId === socket.id ? `${myDisplayName} (You)` : (msg.displayName || 'Peer')} • {msg.timestamp}
                    </span>
                    <div className={`px-4 py-2 rounded-2xl max-w-[85%] text-sm ${msg.senderId === socket.id ? 'bg-primary text-white rounded-tr-sm' : 'bg-surfaceLighter text-textBase rounded-tl-sm'}`}>
                      {msg.text}
                    </div>
                  </div>
                ))}

                {activeRightPanel === 'chat' && messages.length === 0 && (
                  <div className="text-center text-textMuted text-sm py-12">
                    No messages yet. Send a message to start chatting!
                  </div>
                )}
                
                {activeRightPanel === 'transcript' && (
                  <div className="space-y-6">
                    {transcript.map((item, idx) => (
                      <div key={item.id || idx} className="relative pl-4 border-l-2 border-primary/50">
                        <div className="absolute -left-1.5 top-0 w-3 h-3 rounded-full bg-primary" />
                        <span className="text-xs font-semibold text-primary mb-1 block">
                          {item.type === 'speech'
                            ? `${item.speakerId === socket.id ? `${myDisplayName} (You)` : (remoteUser?.displayName || 'Peer')} [Speech · ${item.lang?.startsWith('hi') ? 'हिन्दी' : 'English'}]`
                            : `${item.speakerId === socket.id ? `${myDisplayName} (You)` : (remoteUser?.displayName || 'Peer')} [Sign]`}
                        </span>
                        <p className="text-sm text-white font-medium">"{item.text}"</p>
                        <span className="text-[10px] text-textMuted mt-1 block">
                          {item.timestamp} • {item.type === 'speech' ? 'Voice Caption' : `${Math.round((item.confidence || 0.9) * 100)}% confidence`}
                        </span>
                      </div>
                    ))}
                    {transcript.length === 0 && (
                      <div className="text-center text-textMuted text-sm py-12">
                        No recognized signs recorded in transcript yet.
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Chat Input Box */}
              {activeRightPanel === 'chat' && (
                <div className="p-4 bg-surfaceLighter border-t border-white/5">
                  <form onSubmit={handleSendMessage} className="flex gap-2">
                    <Input 
                      placeholder="Type a message..." 
                      className="h-10 text-sm flex-1 bg-black/20 focus-visible:ring-1 focus-visible:ring-primary border-white/5"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                    />
                    <Button type="submit" size="icon" className="h-10 w-10 shrink-0" disabled={!chatInput.trim()}>
                      <Send className="w-4 h-4" />
                    </Button>
                  </form>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Accessibility Settings Modal */}
      <Modal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} title="Accessibility Settings">
        <div className="space-y-6">
          <div className="flex items-center justify-between p-4 rounded-xl bg-white/5 border border-white/10">
            <div>
              <p className="font-medium text-white mb-1 leading-none">Large Subtitles</p>
              <p className="text-sm text-textMuted">Increase the size of live captions</p>
            </div>
            <button 
              onClick={() => setLargeText(!largeText)}
              className={`w-12 h-6 rounded-full transition-colors relative flex items-center ${largeText ? 'bg-primary' : 'bg-slate-700'}`}
            >
              <span className={`w-5 h-5 bg-white rounded-full absolute shadow-sm transition-transform ${largeText ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>

          <div className="flex items-center justify-between p-4 rounded-xl bg-white/5 border border-white/10">
            <div>
              <p className="font-medium text-white mb-1 leading-none">High Contrast Mode</p>
              <p className="text-sm text-textMuted">Increase global contrast for readability</p>
            </div>
            <button 
              onClick={() => setHighContrast(!highContrast)}
              className={`w-12 h-6 rounded-full transition-colors relative flex items-center ${highContrast ? 'bg-primary' : 'bg-slate-700'}`}
            >
              <span className={`w-5 h-5 bg-white rounded-full absolute shadow-sm transition-transform ${highContrast ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>
          <div className="flex items-center justify-between p-4 rounded-xl bg-white/5 border border-white/10">
            <div>
              <p className="font-medium text-white mb-1 leading-none">Speech Recognition Language</p>
              <p className="text-sm text-textMuted">Select voice recognition language</p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setSpeechLang('hi-IN')
                  if (speechServiceRef.current) speechServiceRef.current.setLanguage('hi-IN')
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  speechLang === 'hi-IN'
                    ? 'bg-amber-500/25 text-amber-300 border-amber-400/50'
                    : 'bg-white/5 text-textMuted border-white/10 hover:text-white'
                }`}
              >
                🇮🇳 हिन्दी (Hindi)
              </button>
              <button
                onClick={() => {
                  setSpeechLang('en-IN')
                  if (speechServiceRef.current) speechServiceRef.current.setLanguage('en-IN')
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  speechLang === 'en-IN'
                    ? 'bg-sky-500/25 text-sky-300 border-sky-400/50'
                    : 'bg-white/5 text-textMuted border-white/10 hover:text-white'
                }`}
              >
                🌐 English
              </button>
            </div>
          </div>
          
          <div className="pt-4 border-t border-white/10 text-xs text-textMuted text-center">
            SignBridge Accessibility Engine
          </div>
        </div>
      </Modal>
    </div>
  )
}

export default VideoCallPage
