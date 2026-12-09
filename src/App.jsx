import React from 'react'
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom'
import { LandingPage } from './pages/LandingPage'
import { RoomSetupPage } from './pages/RoomSetupPage'
import { VideoCallPage } from './pages/VideoCallPage'
import { AboutPage } from './pages/AboutPage'
import { Navbar } from './components/shared/Navbar'

function Layout({ children }) {
  const location = useLocation()
  const isVideoCall = location.pathname.startsWith('/call/')
  
  return (
    <>
      {!isVideoCall && <Navbar />}
      {children}
    </>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <Layout>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/join" element={<RoomSetupPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/call/:roomId" element={<VideoCallPage />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  )
}

export default App
