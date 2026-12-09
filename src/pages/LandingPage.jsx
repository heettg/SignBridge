import React from 'react'
import { motion } from 'framer-motion'
import { Video, MessagesSquare, ScanFace, CheckCircle2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'

export function LandingPage() {
  const features = [
    {
      icon: <ScanFace className="w-6 h-6 text-primary" />,
      title: "Real-time Sign Recognition",
      description: "Advanced AI models detect and interpret hand gestures instantly."
    },
    {
      icon: <MessagesSquare className="w-6 h-6 text-accent" />,
      title: "Live Translated Captions",
      description: "Sign language is translated directly to readable subtitles on screen."
    },
    {
      icon: <Video className="w-6 h-6 text-teal-400" />,
      title: "High-Quality Video",
      description: "Crystal clear low-latency video designed for fluent visual communication."
    }
  ]

  return (
    <div className="min-h-screen pt-24 pb-12 flex flex-col items-center">
      {/* Hero Section */}
      <section className="container mx-auto px-6 text-center max-w-4xl mt-12 mb-20">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-sm font-medium mb-6 ring-1 ring-primary/20">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
            </span>
            Sign language translation is now live
          </div>
          <h1 className="text-5xl md:text-7xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-textBase to-textMuted mb-8 tracking-tight">
            Video calling that <br />
            <span className="bg-clip-text text-transparent bg-gradient-to-r from-primary to-accent">
              speaks every language.
            </span>
          </h1>
          <p className="text-xl text-textMuted mb-10 max-w-2xl mx-auto leading-relaxed">
            Bridge the communication gap. Connect seamlessly using real-time sign language recognition, live captions, and an accessibility-first interface.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Link to="/join">
              <Button size="lg" className="w-full sm:w-auto">
                Start a Call
              </Button>
            </Link>
            <Link to="/join">
              <Button variant="outline" size="lg" className="w-full sm:w-auto text-textBase">
                Join with Code
              </Button>
            </Link>
          </div>
        </motion.div>
      </section>

      {/* Hero Image Mockup */}
      <section className="container mx-auto px-6 mb-24 transform perspective-1000">
        <motion.div
          initial={{ opacity: 0, y: 40, rotateX: 10 }}
          animate={{ opacity: 1, y: 0, rotateX: 0 }}
          transition={{ duration: 0.7, delay: 0.2 }}
          className="relative max-w-5xl mx-auto"
        >
          <div className="absolute -inset-1 bg-gradient-to-r from-primary to-accent rounded-3xl blur opacity-20"></div>
          <Card className="p-2 relative aspect-video bg-[#0B1120] border-white/10 flex items-center justify-center overflow-hidden">
             {/* Mock Video App UI in Hero */}
             <div className="w-full h-full rounded-xl overflow-hidden relative">
               <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center">
                 <Video className="w-16 h-16 text-white/10" />
               </div>
               {/* Overlay Mocks */}
               <div className="absolute bottom-6 left-1/2 -translate-x-1/2 px-6 py-3 bg-black/60 backdrop-blur-md rounded-xl border border-white/10">
                 <p className="text-white text-lg font-medium tracking-wide">
                   "Hello, how are you today?"
                 </p>
               </div>
               <div className="absolute top-4 left-4 px-3 py-1.5 bg-primary/20 backdrop-blur-md border border-primary/30 rounded-full flex items-center gap-2">
                 <ScanFace className="w-4 h-4 text-primary" />
                 <span className="text-xs font-semibold text-primary">Recognizing Sign...</span>
               </div>
             </div>
          </Card>
        </motion.div>
      </section>

      {/* Features */}
      <section className="container mx-auto px-6 max-w-5xl">
        <div className="text-center mb-12">
          <h2 className="text-3xl font-bold mb-4">Accessibility First Design</h2>
          <p className="text-textMuted">Built specifically to empower two-way communication.</p>
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {features.map((feature, idx) => (
            <motion.div
              key={idx}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: idx * 0.1 }}
            >
              <Card className="p-6 h-full hover:bg-white/5 transition-colors cursor-default border-white/5">
                <div className="w-12 h-12 rounded-xl bg-white/5 flex items-center justify-center mb-4 border border-white/10">
                  {feature.icon}
                </div>
                <h3 className="text-xl font-semibold mb-2">{feature.title}</h3>
                <p className="text-textMuted text-sm leading-relaxed">
                  {feature.description}
                </p>
              </Card>
            </motion.div>
          ))}
        </div>
      </section>
    </div>
  )
}
