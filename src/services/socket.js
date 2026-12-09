import { io } from 'socket.io-client'

function resolveBackendUrl() {
  if (typeof window !== 'undefined' && window.location.hostname && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return `${window.location.protocol}//${window.location.hostname}:3000`
  }
  return import.meta.env.VITE_BACKEND_URL || 'http://localhost:3000'
}

const BACKEND_URL = resolveBackendUrl()

export const socket = io(BACKEND_URL, {
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: Infinity,  // Never permanently give up reconnecting
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000       // Cap backoff at 5s so it stays responsive
})

socket.on('connect', () => {
  console.log('[Socket Service] Connected to backend:', socket.id)
})

socket.on('connect_error', (error) => {
  console.error('[Socket Service] Connection error:', error.message)
})

socket.on('disconnect', (reason) => {
  console.warn('[Socket Service] Disconnected:', reason)
})

export default socket
