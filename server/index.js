import express from 'express'
import { createServer } from 'http'
import { Server } from 'socket.io'
import cors from 'cors'
import dotenv from 'dotenv'

dotenv.config()

const PORT = process.env.PORT || 3000
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173'
const MAX_PARTICIPANTS = parseInt(process.env.MAX_PARTICIPANTS || '2', 10)

const corsOptions = {
  origin: (origin, callback) => {
    // Allow any local origin (localhost, 127.0.0.1, LAN IPs) for seamless multi-device testing
    callback(null, true)
  },
  methods: ['GET', 'POST'],
  credentials: true
}

const app = express()
app.use(cors(corsOptions))
app.use(express.json())

const httpServer = createServer(app)
const io = new Server(httpServer, {
  cors: corsOptions
})

// In-Memory Room Store
// Structure: roomId -> { roomId, createdAt, participants: Map(socketId -> { socketId, displayName }), status, transcript: [] }
const rooms = new Map()

// Helper: Generate short alphanumeric room ID (e.g., A7X92K)
function generateRoomId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let id = ''
  for (let i = 0; i < 6; i++) {
    id += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  // Ensure uniqueness
  if (rooms.has(id)) {
    return generateRoomId()
  }
  return id
}

// REST Endpoints
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'SignBridge Backend'
  })
})

app.get('/api/rooms/:roomId', (req, res) => {
  const { roomId } = req.params
  const room = rooms.get(roomId.toUpperCase())
  if (!room) {
    return res.status(404).json({ error: 'ROOM_NOT_FOUND', message: 'Room does not exist' })
  }
  res.json({
    roomId: room.roomId,
    createdAt: room.createdAt,
    participantCount: room.participants.size,
    isFull: room.participants.size >= MAX_PARTICIPANTS,
    status: room.status
  })
})

// Socket.IO Connection & Events
io.on('connection', (socket) => {
  console.log(`[Socket] Connected: ${socket.id}`)

  // Create Room Event
  socket.on('create-room', (payload, callback) => {
    const displayName = payload?.displayName || 'User 1'
    const roomId = generateRoomId()

    const room = {
      roomId,
      createdAt: new Date().toISOString(),
      participants: new Map(),
      status: 'WAITING',
      transcript: []
    }

    room.participants.set(socket.id, { socketId: socket.id, displayName })
    rooms.set(roomId, room)
    socket.join(roomId)

    console.log(`[Room Created] Room ${roomId} created by ${socket.id}`)

    const responseData = {
      roomId,
      participantId: socket.id,
      participants: Array.from(room.participants.values())
    }

    if (typeof callback === 'function') {
      callback({ status: 'ok', ...responseData })
    }

    socket.emit('room-created', responseData)
  })

  // Join Room Event
  socket.on('join-room', (payload, callback) => {
    const rawRoomId = payload?.roomId || ''
    const roomId = rawRoomId.trim().toUpperCase()
    const displayName = payload?.displayName || 'User 2'

    console.log(`[Join Request] ${socket.id} trying to join room ${roomId}`)

    const room = rooms.get(roomId)

    // Check 1: Does room exist?
    if (!room) {
      console.log(`[Join Failed] Room ${roomId} NOT FOUND`)
      const errPayload = { roomId, error: 'ROOM_NOT_FOUND', message: 'Room not found' }
      if (typeof callback === 'function') callback(errPayload)
      socket.emit('room-not-found', errPayload)
      return
    }

    // Clear grace period cleanup timer if active
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer)
      room.cleanupTimer = null
      console.log(`[Room Active] Cleared grace period timer for room ${roomId}`)
    }

    // Check 2: Is socket already in room?
    if (room.participants.has(socket.id)) {
      if (displayName) {
        const p = room.participants.get(socket.id)
        p.displayName = displayName
        // Notify others of updated name
        socket.to(roomId).emit('participant-joined', {
          participantId: socket.id,
          displayName,
          participants: Array.from(room.participants.values())
        })
      }
      const successPayload = {
        roomId,
        participantId: socket.id,
        participants: Array.from(room.participants.values()),
        transcript: room.transcript
      }
      if (typeof callback === 'function') callback({ status: 'ok', ...successPayload })
      socket.emit('room-joined', successPayload)
      return
    }

    // Check 3: Is room full?
    if (room.participants.size >= MAX_PARTICIPANTS) {
      console.log(`[Join Failed] Room ${roomId} is FULL (${room.participants.size}/${MAX_PARTICIPANTS})`)
      const errPayload = { roomId, error: 'ROOM_FULL', message: 'Room is full (Maximum 2 participants)' }
      if (typeof callback === 'function') callback(errPayload)
      socket.emit('room-full', errPayload)
      return
    }

    // Join successful
    room.participants.set(socket.id, { socketId: socket.id, displayName })
    room.status = 'ACTIVE'
    socket.join(roomId)

    const participantsList = Array.from(room.participants.values())

    const successPayload = {
      roomId,
      participantId: socket.id,
      participants: participantsList,
      transcript: room.transcript
    }

    if (typeof callback === 'function') {
      callback({ status: 'ok', ...successPayload })
    }

    socket.emit('room-joined', successPayload)

    // Notify other participants in the room
    socket.to(roomId).emit('participant-joined', {
      participantId: socket.id,
      displayName,
      participants: participantsList
    })

    console.log(`[Room Joined] Socket ${socket.id} joined room ${roomId}. Total: ${room.participants.size}`)

    // If room has 2 participants, emit call-started
    if (room.participants.size === 2) {
      io.to(roomId).emit('call-started', { roomId, participants: participantsList })
    }
  })

  // Participant Ready for WebRTC
  socket.on('participant-ready', ({ roomId }) => {
    if (!roomId) return
    const room = rooms.get(roomId.toUpperCase())
    if (room) {
      socket.to(roomId.toUpperCase()).emit('participant-ready', { participantId: socket.id })
    }
  })

  // WebRTC Signaling: Offer
  socket.on('offer', ({ roomId, offer, targetSocketId }) => {
    console.log(`[WebRTC] Offer from ${socket.id} in room ${roomId}`)
    if (targetSocketId) {
      io.to(targetSocketId).emit('offer', { offer, senderSocketId: socket.id })
    } else if (roomId) {
      socket.to(roomId.toUpperCase()).emit('offer', { offer, senderSocketId: socket.id })
    }
  })

  // WebRTC Signaling: Answer
  socket.on('answer', ({ roomId, answer, targetSocketId }) => {
    console.log(`[WebRTC] Answer from ${socket.id} in room ${roomId}`)
    if (targetSocketId) {
      io.to(targetSocketId).emit('answer', { answer, senderSocketId: socket.id })
    } else if (roomId) {
      socket.to(roomId.toUpperCase()).emit('answer', { answer, senderSocketId: socket.id })
    }
  })

  // WebRTC Signaling: ICE Candidate
  socket.on('ice-candidate', ({ roomId, candidate, targetSocketId }) => {
    if (targetSocketId) {
      io.to(targetSocketId).emit('ice-candidate', { candidate, senderSocketId: socket.id })
    } else if (roomId) {
      socket.to(roomId.toUpperCase()).emit('ice-candidate', { candidate, senderSocketId: socket.id })
    }
  })

  // Caption Update Event
  socket.on('caption-update', (data) => {
    const { roomId, text, confidence, type, label } = data || {}
    if (!roomId) return
    const upperRoomId = roomId.toUpperCase()
    const room = rooms.get(upperRoomId)

    const captionEntry = {
      id: Date.now() + Math.random().toString(36).substring(2, 5),
      speakerId: socket.id,
      text: text || label || '',
      confidence: confidence || 1.0,
      type: type || 'gesture',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    if (room) {
      room.transcript.push(captionEntry)
      // Broadcast caption to room
      io.to(upperRoomId).emit('caption-update', captionEntry)
      io.to(upperRoomId).emit('transcript-update', { transcript: room.transcript })
    }
  })

  // Room Chat Message Event
  socket.on('chat-message', (data) => {
    const { roomId, text } = data || {}
    if (!roomId || !text) return
    const upperRoomId = roomId.toUpperCase()
    const room = rooms.get(upperRoomId)

    const participant = room?.participants.get(socket.id)
    const displayName = participant?.displayName || 'Peer'

    const chatMsg = {
      id: Date.now(),
      senderId: socket.id,
      sender: socket.id,
      displayName,
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }

    io.to(upperRoomId).emit('chat-message', chatMsg)
  })

  // Speech-to-Text Caption Event
  // Only the SENDER's browser sends this; the server relays it to the remote participant only
  socket.on('speech-caption', (data) => {
    const { roomId, text, lang, isFinal } = data || {}
    if (!roomId || !text) return
    const upperRoomId = roomId.toUpperCase()
    const room = rooms.get(upperRoomId)
    if (!room) return

    const participant = room.participants.get(socket.id)
    const displayName = participant?.displayName || 'Peer'

    const speechEntry = {
      id: Date.now() + Math.random().toString(36).substring(2, 5),
      speakerId: socket.id,
      displayName,
      text: text.trim(),
      lang: lang || 'hi-IN',
      isFinal: isFinal !== false,
      captionType: 'speech',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    // Broadcast to everyone in the room (both sender and remote peer see the voice caption)
    io.to(upperRoomId).emit('speech-caption', speechEntry)

    // Only append final results to permanent transcript
    if (speechEntry.isFinal) {
      room.transcript.push({ ...speechEntry, type: 'speech' })
      io.to(upperRoomId).emit('transcript-update', { transcript: room.transcript })
    }
  })

  // Leave Room / End Call Event
  socket.on('leave-room', ({ roomId }) => {
    if (!roomId) return
    handleParticipantLeave(socket, roomId.toUpperCase())
  })

  socket.on('call-ended', ({ roomId }) => {
    if (!roomId) return
    const upperRoomId = roomId.toUpperCase()
    io.to(upperRoomId).emit('call-ended', { roomId: upperRoomId, endedBy: socket.id })
    handleParticipantLeave(socket, upperRoomId)
  })

  // Disconnect Handler
  socket.on('disconnect', () => {
    console.log(`[Socket] Disconnected: ${socket.id}`)
    // Find all rooms this socket belonged to and clean up
    for (const [roomId, room] of rooms.entries()) {
      if (room.participants.has(socket.id)) {
        handleParticipantLeave(socket, roomId)
      }
    }
  })
})

function handleParticipantLeave(socket, roomId) {
  const room = rooms.get(roomId)
  if (!room) return

  room.participants.delete(socket.id)
  socket.leave(roomId)

  console.log(`[Participant Left] Socket ${socket.id} left room ${roomId}. Remaining: ${room.participants.size}`)

  socket.to(roomId).emit('participant-left', {
    participantId: socket.id,
    roomId,
    participants: Array.from(room.participants.values())
  })

  if (room.participants.size === 0) {
    room.status = 'WAITING'
    if (!room.cleanupTimer) {
      console.log(`[Room Grace Period] Room ${roomId} is empty. Retaining for 5 minutes.`)
      room.cleanupTimer = setTimeout(() => {
        if (room.participants.size === 0) {
          console.log(`[Room Cleanup] Room ${roomId} expired after grace period. Removing.`)
          rooms.delete(roomId)
        }
      }, 300000) // 5 minutes grace period
    }
  } else {
    room.status = 'WAITING'
  }
}

// Start Server
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`=================================`)
  console.log(` SignBridge Backend Server Active`)
  console.log(` Port: ${PORT}`)
  console.log(` Health Check: http://localhost:${PORT}/api/health`)
  console.log(` Socket.IO CORS Allowed: ${CLIENT_URL}`)
  console.log(`=================================`)
})
