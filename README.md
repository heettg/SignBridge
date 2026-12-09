# SignBridge – Sign Language Recognition Video Call Platform

SignBridge is a two-user web-based communication platform designed to bridge the communication gap between deaf/hard-of-hearing sign language users and non-signers. It combines peer-to-peer WebRTC video calling, real-time MediaPipe hand landmark tracking, TensorFlow.js gesture classification, and Socket.IO signaling to provide automated live subtitling and real-time transcripts.

---

## 🏗️ System Architecture

```
                       ┌─────────────────────────┐
                       │   React Frontend (Vite) │
                       │    (http://localhost:5173)│
                       └───────────┬─────────────┘
                                   │
                 ┌─────────────────┴─────────────────┐
                 │                                   │
      ┌──────────▼───────────┐           ┌───────────▼──────────┐
      │   MediaPipe & TF.js  │           │   WebRTC P2P Stream │
      │   Local Landmark Tracking        │   Video & Audio      │
      └──────────┬───────────┘           └───────────▲──────────┘
                 │                                   │
                 │ Recognized Captions               │ Peer-to-Peer
                 ▼                                   │ Connection
       ┌──────────────────┐               ┌──────────┴──────────┐
       │   Socket.IO      │               │   Socket.IO         │
       │   Captions & Chat│               │   Signaling Server  │
       └─────────┬────────┘               └──────────▲──────────┘
                 │                                   │
                 └─────────────────┬─────────────────┘
                                   │
                       ┌───────────▼─────────────┐
                       │  Node.js + Express.js   │
                       │  Backend Server         │
                       │  (http://localhost:3000)│
                       └─────────────────────────┘
```

### Technical Responsibilities
1. **WebRTC**: Responsible for peer-to-peer real-time video and audio streaming directly between user browsers.
2. **Socket.IO**: Responsible for room creation, user join management, WebRTC signaling (`offer`, `answer`, `ice-candidate`), live caption broadcasting, and room transcript synchronization.
3. **Node.js & Express.js**: Hosts the backend server, provides health endpoints (`GET /api/health`), and manages in-memory room states.
4. **MediaPipe Hands**: Tracks 21 3D hand landmarks per hand (63 coordinates for 1 hand, 126 coordinates for 2 hands) directly from local webcam frames.
5. **TensorFlow.js**: Classifies normalized 3D hand landmarks into sign language labels (Alphabet A-Z, Numbers 0-9, Basic Words).
6. **React (Vite + Tailwind CSS)**: Renders the accessible user interface, video screens, live caption overlays, gesture indicators, chat, and transcript timeline.

---

## 🚀 Getting Started (Local Setup)

### Prerequisites
- **Node.js**: v18+ or v20+
- **npm**: v9+

### 1. Install Dependencies

#### Backend:
```bash
cd server
npm install
```

#### Frontend:
```bash
# In project root
npm install
```

---

### 2. Configure Environment Variables

#### Backend (`server/.env`):
```env
PORT=3000
CLIENT_URL=http://localhost:5173
MAX_PARTICIPANTS=2
MIN_CONFIDENCE=0.80
STABILITY_FRAMES=5
PREDICTION_COOLDOWN=800
MOCK_RECOGNITION=true
MODEL_PATH=
```

#### Frontend (`.env`):
```env
VITE_BACKEND_URL=http://localhost:3000
VITE_MOCK_RECOGNITION=true
VITE_MODEL_PATH=/model/model.json
```

---

### 3. Run the Platform

#### Step A: Start Backend Server
```bash
npm run server
```
- Server will start on `http://localhost:3000`
- Health check available at `http://localhost:3000/api/health`

#### Step B: Start Frontend Development Server
In a separate terminal window:
```bash
npm run dev
```
- Frontend will start on `http://localhost:5173`

---

## 🧪 Testing the 2-User Call Flow

1. Open `http://localhost:5173` in your web browser.
2. Click **"New Video Call"** -> A unique 6-character Room ID (e.g., `A7X92K`) is generated.
3. Copy the generated Room ID.
4. Open a second browser window (or Incognito tab) and navigate to `http://localhost:5173/join`.
5. Enter the copied Room ID and click **"Join Room"**.
6. Both browser tabs will establish a peer-to-peer WebRTC video call.
7. Perform hand gestures in front of the webcam.
8. MediaPipe will track hand landmarks, the recognition pipeline will stabilize predictions, and live captions will display on screen and broadcast to the other user's screen in real time.
9. Open the **"Live Transcript"** or **"Room Chat"** side panels to view real-time logs.

---

## 🔌 API & Socket.IO Events Reference

### REST API
| Endpoint | Method | Response | Description |
| :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | `{ "status": "ok", "service": "SignBridge Backend" }` | Server health check |
| `/api/rooms/:roomId` | `GET` | `{ "roomId": "A7X92K", "isFull": false, ... }` | Fetch room state |

### Socket.IO Event Dictionary

#### Client → Server
| Event | Payload | Description |
| :--- | :--- | :--- |
| `create-room` | `{ displayName }` | Request backend to generate new short room ID |
| `join-room` | `{ roomId, displayName }` | Request to join room (validates room exists and size < 2) |
| `participant-ready` | `{ roomId }` | Signal readiness for WebRTC negotiation |
| `offer` | `{ roomId, offer, targetSocketId }` | Relay WebRTC offer to target peer |
| `answer` | `{ roomId, answer, targetSocketId }` | Relay WebRTC answer to target peer |
| `ice-candidate` | `{ roomId, candidate, targetSocketId }` | Relay WebRTC ICE candidate |
| `caption-update` | `{ roomId, text, confidence, type }` | Broadcast recognized sign language caption |
| `chat-message` | `{ roomId, text }` | Send text message to room chat |
| `leave-room` | `{ roomId }` | Leave current call session |
| `call-ended` | `{ roomId }` | Terminate call for all participants |

#### Server → Client
| Event | Payload | Description |
| :--- | :--- | :--- |
| `room-created` | `{ roomId, participantId }` | Confirms room creation |
| `room-joined` | `{ roomId, participants, transcript }` | Confirms room join success |
| `room-not-found` | `{ roomId, error: "ROOM_NOT_FOUND" }` | Emitted when Room ID is invalid |
| `room-full` | `{ roomId, error: "ROOM_FULL" }` | Emitted when room already has 2 users |
| `participant-joined` | `{ participantId, displayName }` | Notifies peer that a user joined |
| `participant-left` | `{ participantId, roomId }` | Notifies peer that user left |
| `caption-update` | `{ speakerId, text, confidence, timestamp }` | Receives live caption from peer |
| `transcript-update` | `{ transcript }` | Real-time room transcript payload |

---

## 🤖 Sign Language Recognition Pipeline

1. **Landmark Extraction**: MediaPipe Hands extracts 21 3D landmarks per hand `(x, y, z)`.
2. **Landmark Normalization**: `landmarkNormalizer.js` shifts coordinates so the wrist point (landmark 0) is at origin `(0,0,0)` and scales by maximum bounding box distance, making classification invariant to hand position and camera distance.
3. **Temporal Sequence Buffering**: Supports frame sequences (up to 20 frames) for temporal motion-based signs (`J`, `Z`, dynamic words).
4. **Prediction Stabilization**: `predictionStabilizer.js` enforces `STABILITY_FRAMES = 5`, `MIN_CONFIDENCE = 0.80`, and `PREDICTION_COOLDOWN = 800ms` to prevent frame-by-frame text stuttering.
5. **Development Mock Mode**: Controlled by `MOCK_RECOGNITION=true` environment flag for testing full WebRTC + Socket.IO live caption flows when model weights are not loaded. When `MOCK_RECOGNITION=false`, the system uses the trained TensorFlow.js model.

---

## 🎓 Viva / Presentation Guide

### Key Exam Questions & Answers

**Q1: Why is WebRTC used for video and Socket.IO for signaling?**
> *Answer*: WebRTC delivers low-latency peer-to-peer media streaming directly between user browsers, avoiding server bandwidth bottlenecks. Socket.IO is used only for room discovery, WebRTC session negotiation (`offer`, `answer`, `ICE candidates`), live caption broadcasting, and chat.

**Q2: How are hand landmarks normalized?**
> *Answer*: MediaPipe outputs raw pixel coordinates which vary depending on user position. We normalize by subtracting the wrist coordinates `(x0, y0, z0)` from all 21 points and dividing by the maximum palm radius. This makes the landmark vector invariant to scale and translation.

**Q3: How do you prevent duplicate captions from flooding the screen?**
> *Answer*: We implemented a `PredictionStabilizer` that requires 5 consecutive video frames to agree on the same gesture with >= 80% confidence, followed by an 800ms cooldown period before emitting a new caption event.

**Q4: Is any user video or biometric landmark data stored on a database?**
> *Answer*: No. Video and audio remain strictly peer-to-peer over WebRTC. Hand landmark processing occurs entirely client-side in the browser. Rooms, call sessions, and transcripts are stored temporarily in-memory and cleared when call ends.

---

## 📌 Future Improvements
- Multi-hand temporal sequence classification using LSTM/Transformer models.
- Support for Indian Sign Language (ISL) and International Sign (IS) gesture sets.
- Offline desktop packaging via Electron.
