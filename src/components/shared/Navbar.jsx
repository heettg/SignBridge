import React from 'react'
import { Link } from 'react-router-dom'
import { Hand } from 'lucide-react'

export function Navbar() {

  return (
    <nav className="fixed top-0 w-full z-40 border-b border-white/5 bg-background/50 backdrop-blur-xl">
      <div className="container mx-auto px-6 h-16 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2 text-textBase font-bold text-xl tracking-tight">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-primary to-accent flex items-center justify-center shadow-lg shadow-primary/20">
            <Hand className="w-5 h-5 text-white" />
          </div>
          SignBridge
        </Link>
        <div className="flex items-center gap-6 text-sm font-medium text-textMuted">
          <Link to="/" className="hover:text-textBase transition-colors">Home</Link>
          <Link to="/join" className="hover:text-textBase transition-colors">Join Room</Link>
          <Link to="/about" className="hover:text-textBase transition-colors">About Us</Link>
        </div>
      </div>
    </nav>
  )
}
