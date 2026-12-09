import { pipeline, env } from '@huggingface/transformers'

// Configure Transformers.js for browser Web Worker execution
env.allowLocalModels = false
env.useBrowserCache = true

const MODEL_ID = 'Xenova/whisper-base'

let transcriberPromise = null
let transcriberInstance = null

async function getTranscriber() {
  if (transcriberInstance) return transcriberInstance
  if (!transcriberPromise) {
    self.postMessage({
      type: 'status',
      status: 'loading',
      message: 'Initializing Speech AI model (first run downloads ~75 MB, cached afterwards)...',
      progress: 0
    })

    const fileProgress = new Map()

    transcriberPromise = pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (info) => {
        if (info.status === 'progress' && info.file) {
          fileProgress.set(info.file, info.progress || 0)
          let sum = 0
          for (const v of fileProgress.values()) sum += v
          const avg = Math.round(sum / Math.max(fileProgress.size, 1))
          self.postMessage({
            type: 'progress',
            progress: Math.min(99, avg),
            file: info.file
          })
        } else if (info.status === 'ready') {
          self.postMessage({
            type: 'progress',
            progress: 100
          })
        }
      }
    }).then((instance) => {
      transcriberInstance = instance
      self.postMessage({ type: 'ready' })
      return instance
    }).catch((err) => {
      transcriberPromise = null
      throw err
    })
  }
  return transcriberPromise
}

self.addEventListener('message', async (event) => {
  const { type, id, audio, language } = event.data || {}

  if (type === 'init') {
    try {
      await getTranscriber()
    } catch (err) {
      self.postMessage({
        type: 'error',
        message: err?.message || 'Failed to load Whisper speech model'
      })
    }
    return
  }

  if (type === 'transcribe') {
    try {
      const transcriber = await getTranscriber()
      const whisperLang = language && language.startsWith('hi') ? 'hindi' : 'english'

      const output = await transcriber(audio, {
        language: whisperLang,
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: false
      })

      const rawText = (output?.text || '').trim()
      self.postMessage({
        type: 'result',
        id,
        text: rawText,
        language
      })
    } catch (err) {
      self.postMessage({
        type: 'error',
        id,
        message: err?.message || 'Speech transcription error'
      })
    }
  }
})
