import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';

interface UseVoiceAgentOptions {
  defaultSpeak?: boolean;
  defaultAutoRun?: boolean;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio'));
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

export function useVoiceAgent(options: UseVoiceAgentOptions = {}) {
  const [speechSupported, setSpeechSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micMode, setMicMode] = useState<'speech' | 'recorder'>('speech');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  // Silent-by-design: no spoken TTS voice output should ever play.
  const ttsSupported = false;
  const isSpeaking = false;
  const ttsEnabled = false;
  const setTtsEnabled = useCallback((_val: boolean) => {
    // intentionally silent
  }, []);

  const [handsFree, setHandsFreeState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('editdesk_voice_handsfree');
      return saved === null ? (options.defaultAutoRun ?? true) : saved === 'true';
    } catch {
      return options.defaultAutoRun ?? true;
    }
  });

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const vadTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const maxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const latestFinalRef = useRef('');
  const latestInterimRef = useRef('');
  const onResultCallbackRef = useRef<((transcript: string) => void) | null>(null);
  const abortedRef = useRef(false);
  const preferRecorderRef = useRef<boolean>(false);

  const cleanupRecorderResources = useCallback(() => {
    if (vadTimerRef.current) {
      clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (maxTimerRef.current) {
      clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    const win = window as any;
    const hasSpeech = Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
    const hasRecorder =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';
    setSpeechSupported(hasSpeech || hasRecorder);
    try {
      if (!hasSpeech || sessionStorage.getItem('editdesk_prefer_recorder') === '1') {
        preferRecorderRef.current = true;
        setMicMode('recorder');
      }
    } catch {
      if (!hasSpeech) {
        preferRecorderRef.current = true;
        setMicMode('recorder');
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const setHandsFree = useCallback((val: boolean) => {
    setHandsFreeState(val);
    try {
      localStorage.setItem('editdesk_voice_handsfree', String(val));
    } catch {
      // ignore storage quota
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const clearError = useCallback(() => {
    setVoiceError(null);
  }, []);

  const speak = useCallback((_rawText: string, _force = false) => {
    // Silent mode: never emit spoken audio output.
  }, []);

  const stopListening = useCallback(
    (cancelOnly = false) => {
      abortedRef.current = cancelOnly;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      setIsListening(false);
    },
    []
  );

  const startMediaRecorder = useCallback(
    async (onFinalTranscript: (transcript: string) => void) => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setVoiceError('Microphone recording is not supported in this browser. Type your command instead.');
        return false;
      }

      setMicMode('recorder');
      setVoiceError(null);
      abortedRef.current = false;
      onResultCallbackRef.current = onFinalTranscript;
      chunksRef.current = [];
      setInterimTranscript('Recording voice… tap Done when finished');

      try {
        cleanupRecorderResources();
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;

        const mimeType = pickRecorderMimeType();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorderRef.current = recorder;

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          setIsListening(false);
          setInterimTranscript('');
          cleanupRecorderResources();
          recorderRef.current = null;

          if (abortedRef.current) return;
          const recordedType = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: recordedType });
          chunksRef.current = [];
          if (blob.size < 400) {
            setVoiceError('No audio captured. Hold or speak clearly, then tap Done.');
            return;
          }

          setIsTranscribing(true);
          try {
            const b64 = await blobToBase64(blob);
            const res = await api.transcribeAudio(b64, recordedType);
            const text = String(res.text || '').trim();
            if (!text) {
              setVoiceError('No speech detected in recording. Try again.');
              return;
            }
            const cb = onResultCallbackRef.current;
            onResultCallbackRef.current = null;
            if (cb) cb(text);
          } catch (err: any) {
            setVoiceError(err?.message || 'Voice transcription failed.');
          } finally {
            setIsTranscribing(false);
          }
        };

        recorder.start(250);
        setIsListening(true);

        // Lightweight silence auto-stop after speech (VAD) + 15s safety cap
        try {
          const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtx) {
            const audioCtx = new AudioCtx();
            audioCtxRef.current = audioCtx;
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 1024;
            source.connect(analyser);
            const data = new Uint8Array(analyser.fftSize);
            const startedAt = Date.now();
            let heardSpeech = false;
            let lastSoundAt = Date.now();

            vadTimerRef.current = setInterval(() => {
              analyser.getByteTimeDomainData(data);
              let maxDev = 0;
              for (let i = 0; i < data.length; i++) {
                const dev = Math.abs(data[i] - 128) / 128;
                if (dev > maxDev) maxDev = dev;
              }
              const now = Date.now();
              if (maxDev > 0.035) {
                heardSpeech = true;
                lastSoundAt = now;
              }
              if (heardSpeech && now - startedAt > 900 && now - lastSoundAt > 1700) {
                if (recorder.state === 'recording') {
                  recorder.stop();
                }
              }
            }, 150);
          }
        } catch {
          // VAD optional — user can always click Done/Stop manually
        }

        maxTimerRef.current = setTimeout(() => {
          if (recorder.state === 'recording') {
            recorder.stop();
          }
        }, 15000);

        return true;
      } catch (err: any) {
        cleanupRecorderResources();
        setIsListening(false);
        setInterimTranscript('');
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setVoiceError('Microphone access denied. Allow mic permission in browser settings.');
        } else {
          setVoiceError(err?.message || 'Could not start microphone.');
        }
        return false;
      }
    },
    [cleanupRecorderResources]
  );

  const startListening = useCallback(
    (onFinalTranscript: (transcript: string) => void) => {
      stopSpeaking();
      setVoiceError(null);
      latestFinalRef.current = '';
      latestInterimRef.current = '';
      abortedRef.current = false;
      onResultCallbackRef.current = onFinalTranscript;
      setInterimTranscript('');

      const win = window as any;
      const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;

      if (!Rec || preferRecorderRef.current) {
        void startMediaRecorder(onFinalTranscript);
        return true;
      }

      try {
        if (recognitionRef.current) {
          const prev = recognitionRef.current;
          prev.onstart = null;
          prev.onresult = null;
          prev.onerror = null;
          prev.onend = null;
          try {
            prev.abort();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
        }

        const rec = new Rec();
        recognitionRef.current = rec;
        setMicMode('speech');
        rec.lang = 'en-IN';
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;

        let fallbackTriggered = false;

        rec.onstart = () => {
          setIsListening(true);
        };

        rec.onresult = (event: any) => {
          let finalPart = '';
          let interimPart = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = res[0]?.transcript || '';
            if (res.isFinal) {
              finalPart += piece;
            } else {
              interimPart += piece;
            }
          }
          if (finalPart) {
            latestFinalRef.current = `${latestFinalRef.current} ${finalPart}`.trim();
          }
          latestInterimRef.current = interimPart.trim();
          const display = `${latestFinalRef.current} ${latestInterimRef.current}`.trim();
          setInterimTranscript(display);
        };

        rec.onerror = (event: any) => {
          const code = event?.error || 'unknown';
          if (
            (code === 'network' || code === 'service-not-allowed' || code === 'language-not-supported') &&
            !latestFinalRef.current &&
            !abortedRef.current
          ) {
            // Seamless automatic fallback to built-in MediaRecorder + /api/ai/transcribe
            fallbackTriggered = true;
            preferRecorderRef.current = true;
            try {
              sessionStorage.setItem('editdesk_prefer_recorder', '1');
            } catch {
              // ignore
            }
            setIsListening(false);
            const cb = onResultCallbackRef.current;
            if (cb) {
              void startMediaRecorder(cb);
            }
            return;
          }

          if (code === 'not-allowed') {
            setVoiceError('Microphone access denied. Allow mic permission in browser settings.');
          } else if (code === 'no-speech') {
            setVoiceError('No speech detected. Tap the mic and speak clearly.');
          } else if (code !== 'aborted') {
            setVoiceError(`Voice input error (${code})`);
          }
          setIsListening(false);
        };

        rec.onend = () => {
          if (fallbackTriggered) return;
          setIsListening(false);
          const text = (latestFinalRef.current || latestInterimRef.current).trim();
          setInterimTranscript('');
          if (!abortedRef.current && text && onResultCallbackRef.current) {
            const cb = onResultCallbackRef.current;
            onResultCallbackRef.current = null;
            cb(text);
          }
        };

        rec.start();
        return true;
      } catch {
        preferRecorderRef.current = true;
        void startMediaRecorder(onFinalTranscript);
        return true;
      }
    },
    [startMediaRecorder, stopSpeaking]
  );

  const toggleListening = useCallback(
    (onFinalTranscript: (transcript: string) => void) => {
      if (isListening) {
        stopListening(false);
      } else if (!isTranscribing) {
        startListening(onFinalTranscript);
      }
    },
    [isListening, isTranscribing, startListening, stopListening]
  );

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupRecorderResources();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [cleanupRecorderResources]);

  return {
    speechSupported,
    ttsSupported,
    isListening,
    isTranscribing,
    micMode,
    isSpeaking,
    interimTranscript,
    voiceError,
    clearError,
    ttsEnabled,
    setTtsEnabled,
    handsFree,
    setHandsFree,
    startListening,
    stopListening,
    toggleListening,
    speak,
    stopSpeaking,
  };
}
