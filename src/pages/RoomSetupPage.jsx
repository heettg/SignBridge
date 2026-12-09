import React, { useState } from 'react'
import { motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { Video, Keyboard, ArrowRight, AlertCircle, Loader2, User, WifiOff } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import socket from '../services/socket'

/**
 * Wraps a socket emit+callback in a timeout promise.
 * Rejects with 'TIMEOUT' if the server doesn't acknowledge within `ms`.
 */
function emitWithTimeout(event, payload, ms = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT')), ms)
    socket.emit(event, payload, (response) => {
      clearTimeout(timer)
      resolve(response)
    })
  })
}

/**
 * Ensures the socket is connected before proceeding.
 * Handles three states:
 *  1. Already connected → resolves immediately.
 *  2. Actively reconnecting (autoConnect / retry loop active) → waits for 'connect'.
 *  3. Fully disconnected (reconnection exhausted or never started) → forces connect() then waits.
 * Returns true if connected within timeout, false otherwise.
 */
function ensureConnected(timeoutMs = 6000) {
  // Fast path: already connected
  if (socket.connected) return Promise.resolve(true)

  return new Promise((resolve) => {
    let settled = false
    const settle = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.off('connect', onConnect)
      socket.off('connect_error', onError)
      resolve(result)
    }

    const onConnect = () => settle(true)
    // On a definitive connection error, fail immediately rather than waiting the full timeout
    const onError = (err) => {
      console.warn('[ensureConnected] Connection error:', err.message)
      // Don't resolve false yet — let it retry (the reconnection loop will keep trying)
      // Only hard-fail if we hit the outer timeout
    }

    const timer = setTimeout(() => settle(false), timeoutMs)

    socket.once('connect', onConnect)
    socket.on('connect_error', onError)

    // If the socket is not actively trying to reconnect, force a new attempt
    if (!socket.active) {
      socket.connect()
    }
  })
}

export function RoomSetupPage() {
  const [displayName, setDisplayName] = useState(
    sessionStorage.getItem('signbridge_display_name') || 
    localStorage.getItem('signbridge_display_name') || 
    ""
  )
  const [roomCode, setRoomCode] = useState("")
  const [errorMsg, setErrorMsg] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const navigate = useNavigate()

  const handleJoin = async (e) => {
    e.preventDefault()
    const targetCode = roomCode.trim().toUpperCase()
    if (!targetCode) return

    const nameToUse = displayName.trim() || 'User 2'
    sessionStorage.setItem('signbridge_display_name', nameToUse)
    localStorage.setItem('signbridge_display_name', nameToUse)

    setErrorMsg("")
    setIsLoading(true)

    // Ensure socket is connected before proceeding
    const connected = await ensureConnected()
    if (!connected) {
      setIsLoading(false)
      setErrorMsg('Cannot connect to server. Please ensure the backend is running.')
      return
    }

    try {
      // Emit join-room request to backend to validate existence & capacity
      const response = await emitWithTimeout('join-room', { roomId: targetCode, displayName: nameToUse }, 5000)
      setIsLoading(false)
      if (response && response.status === 'ok') {
        navigate(`/call/${targetCode}`, { state: { displayName: nameToUse } })
      } else {
        const err = response?.error || 'INVALID_ROOM_ID'
        if (err === 'ROOM_NOT_FOUND') {
          setErrorMsg('Room not found. Please verify the room code.')
        } else if (err === 'ROOM_FULL') {
          setErrorMsg('Room is full (Maximum 2 participants).')
        } else {
          setErrorMsg(response?.message || 'Unable to join room. Please try again.')
        }
      }
    } catch (err) {
      setIsLoading(false)
      if (err.message === 'TIMEOUT') {
        setErrorMsg('Server did not respond in time. Please check your connection and try again.')
      } else {
        setErrorMsg('An unexpected error occurred. Please try again.')
      }
    }
  }

  const handleCreateNew = async () => {
    const nameToUse = displayName.trim() || 'User 1'
    sessionStorage.setItem('signbridge_display_name', nameToUse)
    localStorage.setItem('signbridge_display_name', nameToUse)

    setErrorMsg("")
    setIsLoading(true)

    // Ensure socket is connected before proceeding
    const connected = await ensureConnected()
    if (!connected) {
      setIsLoading(false)
      setErrorMsg('Cannot connect to server. Please ensure the backend is running.')
      return
    }

    try {
      const response = await emitWithTimeout('create-room', { displayName: nameToUse }, 5000)
      setIsLoading(false)
      if (response && response.roomId) {
        navigate(`/call/${response.roomId}`, { state: { displayName: nameToUse } })
      } else {
        setErrorMsg(response?.message || 'Failed to create room. Please try again.')
      }
    } catch (err) {
      setIsLoading(false)
      if (err.message === 'TIMEOUT') {
        setErrorMsg('Server did not respond in time. Please check your connection and try again.')
      } else {
        setErrorMsg('An unexpected error occurred. Please try again.')
      }
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6 relative overflow-hidden">
      {/* Background decorations */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-primary/20 rounded-full blur-[128px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-accent/20 rounded-full blur-[128px] pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-4xl flex flex-col gap-6 z-10"
      >
        {/* Name Input Bar */}
        <Card className="p-6">
          <div className="space-y-2 max-w-md mx-auto">
            <label className="text-sm font-medium text-textMuted px-1">Your Display Name</label>
            <div className="relative">
              <User className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-textMuted" />
              <Input 
                placeholder="Enter your name (e.g. Alex)" 
                className="pl-12 text-lg"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={20}
              />
            </div>
          </div>
        </Card>

        {/* Shared Error Banner */}
        {errorMsg && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-center gap-3"
          >
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>{errorMsg}</span>
            <button onClick={() => setErrorMsg('')} className="ml-auto text-red-400/60 hover:text-red-300 transition-colors">
              ✕
            </button>
          </motion.div>
        )}

        <div className="grid md:grid-cols-2 gap-8">
          {/* Create Room Side */}
          <Card className="p-8 flex flex-col items-center justify-center text-center space-y-6">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-primary to-accent flex items-center justify-center mb-2 shadow-lg shadow-primary/20">
              <Video className="w-8 h-8 text-white" />
            </div>
            <div>
              <h2 className="text-2xl font-bold mb-2">New Video Call</h2>
              <p className="text-textMuted text-sm px-4">
                Start a new accessibility-enabled room. A code will be generated for the other person to join.
              </p>
            </div>
            <Button size="lg" className="w-full flex items-center justify-center gap-2" onClick={handleCreateNew} disabled={isLoading}>
              {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Create New Room'}
            </Button>
          </Card>

          {/* Join Room Side */}
          <Card className="p-8 flex flex-col justify-center space-y-6">
            <div className="mb-2">
              <h2 className="text-2xl font-bold mb-2">Join Existing</h2>
              <p className="text-textMuted text-sm">
                Enter the room code provided by your partner.
              </p>
            </div>


            <form onSubmit={handleJoin} className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-textMuted px-1">Room Code</label>
                <div className="relative">
                  <Keyboard className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-textMuted" />
                  <Input 
                    placeholder="e.g. A7X92K" 
                    className="pl-12 uppercase tracking-widest text-lg font-mono"
                    value={roomCode}
                    onChange={(e) => {
                      setRoomCode(e.target.value.toUpperCase())
                      setErrorMsg("")
                    }}
                    maxLength={7}
                  />
                </div>
              </div>
              <Button 
                type="submit" 
                variant="outline" 
                size="lg" 
                className="w-full flex items-center justify-center gap-2"
                disabled={!roomCode.trim() || isLoading}
              >
                {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                  <>Join Room <ArrowRight className="w-4 h-4" /></>
                )}
              </Button>
            </form>
          </Card>
        </div>
      </motion.div>
    </div>
  )
}

export default RoomSetupPage
