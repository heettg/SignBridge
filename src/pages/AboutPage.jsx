import React from 'react'
import { motion } from 'framer-motion'
import { BookOpen, GraduationCap, Heart, Lightbulb } from 'lucide-react'
import { Card } from '../components/ui/Card'

export function AboutPage() {
  return (
    <div className="min-h-screen pt-24 pb-12 flex flex-col items-center relative overflow-hidden">
      {/* Background decorations */}
      <div className="absolute top-1/3 left-0 w-96 h-96 bg-primary/10 rounded-full blur-[128px] pointer-events-none" />
      <div className="absolute bottom-0 right-0 w-[500px] h-[500px] bg-accent/10 rounded-full blur-[128px] pointer-events-none" />

      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="container mx-auto px-6 max-w-4xl z-10"
      >
        <div className="text-center mb-16">
          <h1 className="text-4xl md:text-5xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-textBase to-textMuted mb-4 tracking-tight">
            About SignBridge
          </h1>
          <p className="text-lg text-textMuted max-w-2xl mx-auto">
            Bridging the communication gap with accessibility-first design.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-8 mb-12">
          <Card className="p-8 border-white/5 bg-white/5 hover:bg-white/10 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-primary/20 flex items-center justify-center mb-6 border border-primary/30">
              <GraduationCap className="w-6 h-6 text-primary" />
            </div>
            <h2 className="text-2xl font-semibold mb-3">The Origin</h2>
            <p className="text-textMuted leading-relaxed">
              SignBridge was born out of a college project and quickly evolved into a deep passion project. We realized that modern video calling tools rarely cater specifically to the deaf and hard-of-hearing community out-of-the-box, so we decided to build a platform that puts accessibility first.
            </p>
          </Card>

          <Card className="p-8 border-white/5 bg-white/5 hover:bg-white/10 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-accent/20 flex items-center justify-center mb-6 border border-accent/30">
              <Lightbulb className="w-6 h-6 text-accent" />
            </div>
            <h2 className="text-2xl font-semibold mb-3">Our Vision</h2>
            <p className="text-textMuted leading-relaxed">
              While currently focused on real-time translation and accessible communication, our grand aspiration is for SignBridge to become a fully-fledged <strong>Sign Language Teaching Platform</strong>. We want to empower users to learn gestures natively while conversing with others and receiving AI-guided feedback.
            </p>
          </Card>
        </div>

        <Card className="p-8 md:p-12 border-white/10 bg-surface/50 text-center relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-primary/5 to-accent/5" />
          <div className="relative z-10">
            <Heart className="w-12 h-12 text-rose-500 mx-auto mb-6" />
            <h3 className="text-3xl font-bold mb-4">Built with Passion</h3>
            <p className="text-textMuted max-w-xl mx-auto leading-relaxed">
              We continue to iterate on SignBridge to push the boundaries of what is possible in the browser. Using leading edge AI models, real-time WebRTC, and beautiful user interfaces, we hope to make communication frictionless for everyone.
            </p>
          </div>
        </Card>
      </motion.div>
    </div>
  )
}
