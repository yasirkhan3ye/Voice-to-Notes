import { useState, useEffect, useRef, useMemo, useCallback, type FormEvent } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Mic,
  Square,
  Volume2,
  Copy,
  Share2,
  Trash2,
  Check,
  X,
  Plus,
  Search,
  RefreshCw,
  Loader2,
  BookOpen,
  FolderOpen,
  Settings,
  Download,
  LogOut,
  Sun,
  Moon,
  Send,
  Grid,
  MessageSquare,
  Plane,
  Utensils,
  Briefcase,
  ShoppingBag,
  PlusSquare,
  Cpu,
  Tag,
  AlertCircle,
  Sparkles,
  VolumeX,
} from 'lucide-react';
import {
  db,
  collection,
  doc,
  setDoc,
  getDocs,
  deleteDoc,
  writeBatch,
  query,
  where,
  limit,
  orderBy,
  startAfter,
  onSnapshot,
  buildFirestoreErrorInfo,
  OperationType,
  type QueryDocumentSnapshot,
  type DocumentData,
} from './firebase';
import { serverTimestamp } from 'firebase/firestore';
import { useAuth } from './contexts/AuthContext';
import { AuthScreen } from './components/AuthScreen';
import { NoteCard } from './components/NoteCard';
import {
  AUTO_DETECT_LANG,
  DEFAULT_CATEGORIES,
  SUPPORTED_LANGUAGES,
  CATEGORY_ICON_COLORS,
  type CategoryColor,
  type CustomCategory,
  type TranslationNote,
} from './types';
import {
  transcribeAudioBinary,
  polishAndCategorizeNote,
  synthesizeSpeechBlob,
  TtsServiceError,
} from './services/geminiService';
import { encodeCompactNote, decodeStoredNote } from './utils/noteCompression';
import {
  getCachedAudioBlob,
  putCachedAudioBlob,
  clearPersistentAudioCache,
} from './utils/audioCache';

type AppTab = 'record' | 'notes' | 'categories' | 'settings';

const NOTES_PAGE_SIZE = 25;
const VOICE_PRESETS = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'] as const;
const COLOR_OPTIONS: CategoryColor[] = ['slate', 'amber', 'rose', 'blue', 'purple', 'emerald', 'indigo', 'pink'];

const LANGUAGE_OPTIONS = [
  { value: AUTO_DETECT_LANG, shortLabel: 'Auto', fullLabel: 'Auto-Detect' },
  ...SUPPORTED_LANGUAGES.map((l) => ({ value: l.name, shortLabel: l.name, fullLabel: l.name })),
];

const isRtlScript = (text: string) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);

const mapLanguageToBcp47 = (lang: string): string => {
  const lower = lang.toLowerCase();
  if (lower.includes('urdu')) return 'ur-PK';
  if (lower.includes('pashto')) return 'ps-AF';
  if (lower.includes('italian')) return 'it-IT';
  if (lower.includes('english')) return 'en-US';
  return 'en-US';
};

const getInitials = (name: string, email: string): string => {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
};

const pickSupportedAudioMime = (): string => {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return 'audio/webm';
};

const renderCategoryIcon = (iconName: string) => {
  const props = { className: 'size-4' };
  switch (iconName) {
    case 'MessageSquare':
      return <MessageSquare {...props} />;
    case 'Plane':
      return <Plane {...props} />;
    case 'Utensils':
      return <Utensils {...props} />;
    case 'Briefcase':
      return <Briefcase {...props} />;
    case 'ShoppingBag':
      return <ShoppingBag {...props} />;
    case 'PlusSquare':
      return <PlusSquare {...props} />;
    case 'Cpu':
      return <Cpu {...props} />;
    case 'Tag':
      return <Tag {...props} />;
    default:
      return <Grid {...props} />;
  }
};

const formatDuration = (seconds: number): string => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const generateDocId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `n_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

export function App() {
  const { user, loading: authLoading, logout, updateVocabulary } = useAuth();

  // Theme & preferences
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('voice_notes_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => {
    try {
      return localStorage.getItem('voice_notes_autospeak') === 'true';
    } catch {
      return false;
    }
  });
  const [smartCleanup, setSmartCleanup] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('voice_notes_cleanup');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [voicePreset, setVoicePreset] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('voice_notes_voice');
      return saved && (VOICE_PRESETS as readonly string[]).includes(saved) ? saved : 'Kore';
    } catch {
      return 'Kore';
    }
  });

  // Navigation & filters
  const [activeTab, setActiveTab] = useState<AppTab>('record');
  const [selectedLang, setSelectedLang] = useState<string>(AUTO_DETECT_LANG);
  const [notesSearch, setNotesSearch] = useState('');
  const [categorySearch, setCategorySearch] = useState('');

  // Notes state (paged + local cache)
  const [notes, setNotes] = useState<TranslationNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [loadingMoreNotes, setLoadingMoreNotes] = useState(false);
  const [hasMoreNotes, setHasMoreNotes] = useState(false);
  const [lastDocCursor, setLastDocCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [usingFallbackQuery, setUsingFallbackQuery] = useState(false);

  // Categories state
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>([]);
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryColor, setNewCategoryColor] = useState<CategoryColor>('amber');
  const [creatingCategory, setCreatingCategory] = useState(false);

  // Active note / recording studio
  const [activeNote, setActiveNote] = useState<TranslationNote | null>(null);
  const [liveDraft, setLiveDraft] = useState('');
  const [previewDraft, setPreviewDraft] = useState('');
  const [typedInput, setTypedInput] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [processingStage, setProcessingStage] = useState<'idle' | 'transcribing' | 'polishing' | 'saving'>('idle');
  const [copiedActive, setCopiedActive] = useState(false);

  // Audio playback state
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [loadingAudioKey, setLoadingAudioKey] = useState<string | null>(null);
  const [ttsCooldownUntil, setTtsCooldownUntil] = useState<number>(0);

  // Settings helpers
  const [vocabInput, setVocabInput] = useState('');
  const [savingVocab, setSavingVocab] = useState(false);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deletingCategoryId, setDeletingCategoryId] = useState<string | null>(null);

  // Toast
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);

  // Refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<any>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingCanceledRef = useRef(false);
  const recordingMimeRef = useRef('audio/webm');
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const audioCacheRef = useRef<Map<string, Blob>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3400);
  }, []);

  // Theme sync
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('voice_notes_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem('voice_notes_autospeak', String(autoSpeak));
    } catch {
      // ignore
    }
  }, [autoSpeak]);

  useEffect(() => {
    try {
      localStorage.setItem('voice_notes_cleanup', String(smartCleanup));
    } catch {
      // ignore
    }
  }, [smartCleanup]);

  useEffect(() => {
    try {
      localStorage.setItem('voice_notes_voice', voicePreset);
    } catch {
      // ignore
    }
  }, [voicePreset]);

  // Combined category list
  const allCategories = useMemo(() => {
    const custom = customCategories.map((c) => ({
      id: c.name,
      docId: c.id,
      name: c.name,
      icon: 'Tag',
      color: c.color,
      isCustom: true,
    }));
    const defaults = DEFAULT_CATEGORIES.map((c) => ({
      id: c.id,
      docId: c.id,
      name: c.name,
      icon: c.icon,
      color: c.color,
      isCustom: false,
    }));
    const seen = new Set<string>();
    return [...defaults, ...custom].filter((item) => {
      const k = item.name.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [customCategories]);

  const categoryOptions = useMemo(
    () => allCategories.map((c) => ({ id: c.id, name: c.name, color: c.color })),
    [allCategories]
  );

  // Stop any active audio playback
  const stopAudio = useCallback(() => {
    if (audioElementRef.current) {
      audioElementRef.current.pause();
      audioElementRef.current.currentTime = 0;
      audioElementRef.current = null;
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingKey(null);
    setLoadingAudioKey(null);
  }, []);

  // Device speechSynthesis fallback
  const playWithDeviceVoice = useCallback(
    (text: string, langName: string, playKey: string, notice?: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        showToast('Voice playback is unavailable on this device.', 'error');
        setPlayingKey(null);
        setLoadingAudioKey(null);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const targetCode = mapLanguageToBcp47(langName);
      utterance.lang = targetCode;

      const voices = window.speechSynthesis.getVoices();
      const langPrefix = targetCode.split('-')[0].toLowerCase();
      const matched =
        voices.find((v) => v.lang.toLowerCase() === targetCode.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (matched) utterance.voice = matched;

      utterance.onstart = () => {
        setLoadingAudioKey(null);
        setPlayingKey(playKey);
      };
      utterance.onend = () => {
        setPlayingKey(null);
      };
      utterance.onerror = () => {
        setPlayingKey(null);
        setLoadingAudioKey(null);
      };

      setLoadingAudioKey(null);
      setPlayingKey(playKey);
      if (notice) showToast(notice, 'info');
      window.speechSynthesis.speak(utterance);
    },
    [showToast]
  );

  // Play blob via HTMLAudioElement
  const playAudioBlob = useCallback((blob: Blob, playKey: string) => {
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
    }
    const url = URL.createObjectURL(blob);
    audioObjectUrlRef.current = url;
    const audio = new Audio(url);
    audioElementRef.current = audio;
    audio.onended = () => {
      setPlayingKey(null);
      if (audioObjectUrlRef.current === url) {
        URL.revokeObjectURL(url);
        audioObjectUrlRef.current = null;
      }
    };
    audio.onerror = () => {
      setPlayingKey(null);
      setLoadingAudioKey(null);
    };
    setLoadingAudioKey(null);
    setPlayingKey(playKey);
    void audio.play().catch(() => {
      setPlayingKey(null);
      setLoadingAudioKey(null);
    });
  }, []);

  // Main TTS playback: memory cache -> persistent Cache API -> server TTS -> device voice fallback
  const toggleAudio = useCallback(
    async (text: string, langName: string, playKey: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;

      if (playingKey === playKey) {
        stopAudio();
        return;
      }

      stopAudio();
      const cacheKey = `${voicePreset}|${langName}|${cleaned}`;

      // 1. In-memory cache
      const memBlob = audioCacheRef.current.get(cacheKey);
      if (memBlob) {
        playAudioBlob(memBlob, playKey);
        return;
      }

      setLoadingAudioKey(playKey);

      // 2. Persistent browser Cache Storage
      const diskBlob = await getCachedAudioBlob(cacheKey);
      if (diskBlob) {
        audioCacheRef.current.set(cacheKey, diskBlob);
        playAudioBlob(diskBlob, playKey);
        return;
      }

      // 3. Respect 429 cooldown without wasting requests
      if (Date.now() < ttsCooldownUntil) {
        playWithDeviceVoice(
          cleaned,
          langName,
          playKey,
          'Using device voice while neural audio resets.'
        );
        return;
      }

      // 4. Server neural TTS
      try {
        const blob = await synthesizeSpeechBlob(cleaned, langName, voicePreset);
        audioCacheRef.current.set(cacheKey, blob);
        void putCachedAudioBlob(cacheKey, blob);
        playAudioBlob(blob, playKey);
      } catch (err) {
        if (err instanceof TtsServiceError && (err.status === 429 || err.code === 'rate_limit')) {
          setTtsCooldownUntil(Date.now() + 15 * 60 * 1000);
          playWithDeviceVoice(
            cleaned,
            langName,
            playKey,
            'Neural voice limit reached — playing with device voice.'
          );
          return;
        }
        playWithDeviceVoice(cleaned, langName, playKey, 'Switched to device voice playback.');
      }
    },
    [playingKey, stopAudio, voicePreset, ttsCooldownUntil, playAudioBlob, playWithDeviceVoice]
  );

  // Decode a Firestore snapshot batch
  const decodeSnapshotDocs = useCallback(async (docs: QueryDocumentSnapshot<DocumentData>[]) => {
    return Promise.all(docs.map((d) => decodeStoredNote(d.id, d.data() as Record<string, unknown>)));
  }, []);

  // Load first page of notes
  const loadNotesPage = useCallback(
    async (uid: string, options?: { append?: boolean; cursor?: QueryDocumentSnapshot<DocumentData> | null }) => {
      const append = Boolean(options?.append);
      if (append) {
        setLoadingMoreNotes(true);
      } else {
        setNotesLoading(true);
      }

      try {
        let docs: QueryDocumentSnapshot<DocumentData>[] = [];
        let fallbackUsed = false;

        try {
          const baseConstraints = [
            where('userId', '==', uid),
            orderBy('timestamp', 'desc'),
            limit(NOTES_PAGE_SIZE + 1),
          ];
          const q =
            append && options?.cursor
              ? query(collection(db, 'notes'), where('userId', '==', uid), orderBy('timestamp', 'desc'), startAfter(options.cursor), limit(NOTES_PAGE_SIZE + 1))
              : query(collection(db, 'notes'), ...baseConstraints);
          const snap = await getDocs(q);
          docs = snap.docs;
        } catch (indexErr) {
          const msg = indexErr instanceof Error ? indexErr.message : String(indexErr);
          if (msg.toLowerCase().includes('index') || msg.toLowerCase().includes('failed-precondition')) {
            fallbackUsed = true;
            const snap = await getDocs(
              query(collection(db, 'notes'), where('userId', '==', uid), limit(100))
            );
            docs = [...snap.docs].sort((a, b) => {
              const ta = Number(a.data().timestamp || 0);
              const tb = Number(b.data().timestamp || 0);
              return tb - ta;
            });
          } else {
            throw indexErr;
          }
        }

        const hasMore = !fallbackUsed && docs.length > NOTES_PAGE_SIZE;
        const slice = hasMore ? docs.slice(0, NOTES_PAGE_SIZE) : docs;
        const decoded = await decodeSnapshotDocs(slice);

        setUsingFallbackQuery(fallbackUsed);
        setHasMoreNotes(hasMore);
        setLastDocCursor(slice.length > 0 ? slice[slice.length - 1] : null);

        if (append) {
          setNotes((prev) => {
            const existingIds = new Set(prev.map((n) => n.id));
            return [...prev, ...decoded.filter((n) => !existingIds.has(n.id))];
          });
        } else {
          setNotes(decoded);
          setActiveNote((prev) => {
            if (!prev) return decoded[0] ?? null;
            return decoded.find((n) => n.id === prev.id) ?? decoded[0] ?? null;
          });
        }
      } catch (err) {
        console.error(
          'Load notes error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'notes'))
        );
        showToast('Could not load notes right now.', 'error');
      } finally {
        setNotesLoading(false);
        setLoadingMoreNotes(false);
      }
    },
    [decodeSnapshotDocs, showToast]
  );

  // Initial load on user change + categories listener
  useEffect(() => {
    if (!user) {
      setNotes([]);
      setCustomCategories([]);
      setActiveNote(null);
      setHasMoreNotes(false);
      setLastDocCursor(null);
      return;
    }

    void loadNotesPage(user.id);

    const catQuery = query(
      collection(db, 'categories'),
      where('userId', '==', user.id),
      limit(100)
    );
    const unsub = onSnapshot(
      catQuery,
      (snap) => {
        const items: CustomCategory[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              userId: typeof data.userId === 'string' ? data.userId : user.id,
              name: typeof data.name === 'string' ? data.name : 'Custom',
              color: (COLOR_OPTIONS.includes(data.color as CategoryColor)
                ? data.color
                : 'amber') as CategoryColor,
              createdAt: data.createdAt,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
        setCustomCategories(items);
      },
      (err) => {
        console.warn(
          'Categories listener error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'categories'))
        );
      }
    );

    return () => unsub();
  }, [user, loadNotesPage]);

  // Cleanup recorder & audio on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      stopAudio();
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [stopAudio]);

  // Helper to batch-delete an array of note IDs or QueryDocumentSnapshots
  const batchDeleteDocRefs = async (docRefs: ReturnType<typeof doc>[]) => {
    const chunkSize = 400;
    for (let i = 0; i < docRefs.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const ref of docRefs.slice(i, i + chunkSize)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  };

  // Persist new note via compact encoder
  const processAndSaveNote = useCallback(
    async (rawText: string, sourceLangHint: string) => {
      if (!user) return;
      const trimmed = rawText.trim();
      if (!trimmed) {
        setProcessingStage('idle');
        setPreviewDraft('');
        showToast('No speech detected — try speaking a little closer.', 'info');
        return;
      }

      setPreviewDraft(trimmed);
      setProcessingStage('polishing');

      let finalText = trimmed;
      let detectedLanguage = sourceLangHint === AUTO_DETECT_LANG ? 'Detected' : sourceLangHint;
      let category = 'General';

      try {
        const polished = await polishAndCategorizeNote(
          trimmed,
          sourceLangHint,
          smartCleanup,
          customCategories.map((c) => c.name),
          user.customVocabulary
        );
        finalText = polished.text || trimmed;
        detectedLanguage = polished.detectedLanguage || detectedLanguage;
        category = polished.category || 'General';
      } catch {
        showToast('Saved raw note (smart cleanup unavailable).', 'info');
      }

      setProcessingStage('saving');

      const docId = generateDocId();
      const timestamp = Date.now();

      try {
        const encoded = await encodeCompactNote({
          userId: user.id,
          originalText: finalText,
          translatedText: finalText,
          sourceLang: detectedLanguage,
          targetLang: detectedLanguage,
          category,
          timestamp,
        });
        await setDoc(doc(db, 'notes', docId), encoded);

        const created: TranslationNote = {
          id: docId,
          userId: user.id,
          originalText: finalText,
          translatedText: finalText,
          sourceLang: detectedLanguage,
          targetLang: detectedLanguage,
          category,
          timestamp,
        };
        setNotes((prev) => [created, ...prev]);
        setActiveNote(created);
        setPreviewDraft('');
        setLiveDraft('');
        showToast(`Saved to ${category}`);

        if (autoSpeak) {
          void toggleAudio(created.originalText, created.sourceLang, created.id);
        }
      } catch (err) {
        console.error(
          'Save note error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.CREATE, `notes/${docId}`))
        );
        showToast('Could not save note to database.', 'error');
      } finally {
        setProcessingStage('idle');
      }
    },
    [user, smartCleanup, customCategories, autoSpeak, showToast, toggleAudio]
  );

  // Start recording
  const startRecording = async () => {
    if (isRecording || processingStage !== 'idle' || !user) return;
    stopAudio();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      showToast('Microphone access is not available in this browser.', 'error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordingCanceledRef.current = false;
      audioChunksRef.current = [];
      setLiveDraft('');
      setPreviewDraft('');
      setRecordingSeconds(0);

      const mime = pickSupportedAudioMime();
      recordingMimeRef.current = mime;
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        if (recordingTimerRef.current) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        if (recognitionRef.current) {
          try {
            recognitionRef.current.stop();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
        }

        if (recordingCanceledRef.current) {
          setLiveDraft('');
          setPreviewDraft('');
          setProcessingStage('idle');
          return;
        }

        const blob = new Blob(audioChunksRef.current, { type: recordingMimeRef.current });
        audioChunksRef.current = [];
        if (blob.size === 0) {
          setProcessingStage('idle');
          showToast('Recording was empty. Please try again.', 'info');
          return;
        }

        setProcessingStage('transcribing');
        try {
          const result = await transcribeAudioBinary(
            blob,
            recordingMimeRef.current,
            selectedLang,
            user.customVocabulary
          );
          await processAndSaveNote(result.text, selectedLang);
        } catch (err) {
          setProcessingStage('idle');
          showToast(
            err instanceof Error ? err.message : 'Transcription failed. Please try again.',
            'error'
          );
        }
      };

      recorder.start(250);
      setIsRecording(true);

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);

      // Optional live browser SpeechRecognition draft (non-blocking)
      const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = selectedLang === AUTO_DETECT_LANG ? 'en-US' : mapLanguageToBcp47(selectedLang);
          rec.onresult = (event: any) => {
            let interim = '';
            for (let i = 0; i < event.results.length; i++) {
              interim += event.results[i][0]?.transcript || '';
            }
            if (interim.trim()) setLiveDraft(interim.trim());
          };
          rec.onerror = () => {
            // Silently ignore — MediaRecorder + server transcribe is authoritative
          };
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // ignore
        }
      }
    } catch (err) {
      showToast('Please allow microphone permission to record notes.', 'error');
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    if (!isRecording) return;
    recordingCanceledRef.current = false;
    setIsRecording(false);
    try {
      mediaRecorderRef.current?.stop();
    } catch {
      setProcessingStage('idle');
    }
  };

  const cancelRecording = () => {
    if (!isRecording) return;
    recordingCanceledRef.current = true;
    setIsRecording(false);
    setLiveDraft('');
    setRecordingSeconds(0);
    try {
      mediaRecorderRef.current?.stop();
    } catch {
      setProcessingStage('idle');
    }
  };

  // Typed note submit
  const handleTypedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = typedInput.trim();
    if (!trimmed || processingStage !== 'idle' || isRecording) return;
    setTypedInput('');
    await processAndSaveNote(trimmed, selectedLang);
  };

  // Update note inline (replaces doc cleanly via setDoc to avoid compact/legacy field collisions)
  const handleUpdateNote = async (
    note: TranslationNote,
    updates: { text: string; category: string }
  ) => {
    if (!user) return;
    try {
      const encoded = await encodeCompactNote({
        userId: user.id,
        originalText: updates.text,
        translatedText: updates.text,
        sourceLang: note.sourceLang,
        targetLang: note.sourceLang,
        category: updates.category,
        timestamp: note.timestamp,
      });
      await setDoc(doc(db, 'notes', note.id), encoded);

      const updated: TranslationNote = {
        ...note,
        originalText: updates.text,
        translatedText: updates.text,
        targetLang: note.sourceLang,
        category: updates.category,
      };
      setNotes((prev) => prev.map((n) => (n.id === note.id ? updated : n)));
      setActiveNote((prev) => (prev?.id === note.id ? updated : prev));
      showToast('Note updated');
    } catch (err) {
      console.error(
        'Update note error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `notes/${note.id}`))
      );
      showToast('Could not update note.', 'error');
    }
  };

  // Delete single note
  const handleDeleteNote = async (id: string) => {
    stopAudio();
    try {
      await deleteDoc(doc(db, 'notes', id));
      setNotes((prev) => {
        const next = prev.filter((n) => n.id !== id);
        setActiveNote((curr) => (curr?.id === id ? next[0] ?? null : curr));
        return next;
      });
      showToast('Note deleted');
    } catch (err) {
      console.error(
        'Delete note error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.DELETE, `notes/${id}`))
      );
      showToast('Could not delete note.', 'error');
    }
  };

  // Permanently delete all user notes matching a category from Firestore
  const deleteNotesByCategory = async (categoryName: string) => {
    if (!user) return 0;
    const snap = await getDocs(
      query(
        collection(db, 'notes'),
        where('userId', '==', user.id),
        where('category', '==', categoryName)
      )
    );
    if (!snap.empty) {
      await batchDeleteDocRefs(snap.docs.map((d) => d.ref));
    }
    const deletedIds = new Set(snap.docs.map((d) => d.id));
    setNotes((prev) => {
      const next = prev.filter(
        (n) => !deletedIds.has(n.id) && n.category.toLowerCase() !== categoryName.toLowerCase()
      );
      setActiveNote((curr) => (curr && (deletedIds.has(curr.id) || curr.category.toLowerCase() === categoryName.toLowerCase()) ? next[0] ?? null : curr));
      return next;
    });
    return snap.size;
  };

  // Add custom category
  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const name = newCategoryName.trim().slice(0, 60);
    if (!name) return;

    const duplicate = allCategories.some((c) => c.name.toLowerCase() === name.toLowerCase());
    if (duplicate) {
      showToast('That category already exists.', 'error');
      return;
    }

    setCreatingCategory(true);
    const docId = generateDocId();
    try {
      await setDoc(doc(db, 'categories', docId), {
        id: docId,
        userId: user.id,
        name,
        color: newCategoryColor,
        createdAt: serverTimestamp(),
      });
      setNewCategoryName('');
      setShowAddCategory(false);
      showToast(`Added "${name}"`);
    } catch (err) {
      console.error(
        'Add category error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.CREATE, `categories/${docId}`))
      );
      showToast('Could not create category.', 'error');
    } finally {
      setCreatingCategory(false);
    }
  };

  // Delete custom category AND permanently delete all its notes from Firestore
  const handleDeleteCategory = async (cat: CustomCategory) => {
    if (!user) return;
    setDeletingCategoryId(cat.id);
    try {
      const removedCount = await deleteNotesByCategory(cat.name);
      await deleteDoc(doc(db, 'categories', cat.id));
      showToast(
        removedCount > 0
          ? `Deleted "${cat.name}" and ${removedCount} note${removedCount === 1 ? '' : 's'}.`
          : `Deleted "${cat.name}".`
      );
    } catch (err) {
      console.error(
        'Delete category error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.DELETE, `categories/${cat.id}`))
      );
      showToast('Could not delete category.', 'error');
    } finally {
      setDeletingCategoryId(null);
    }
  };

  // Clear all user notes from Firestore + clear persistent audio cache
  const handleClearAllData = async () => {
    if (!user) return;
    setClearingAll(true);
    try {
      stopAudio();
      const snap = await getDocs(
        query(collection(db, 'notes'), where('userId', '==', user.id))
      );
      if (!snap.empty) {
        await batchDeleteDocRefs(snap.docs.map((d) => d.ref));
      }
      audioCacheRef.current.clear();
      await clearPersistentAudioCache();
      setNotes([]);
      setActiveNote(null);
      setHasMoreNotes(false);
      setLastDocCursor(null);
      setShowClearAllModal(false);
      showToast('All notes cleared from database.');
    } catch (err) {
      console.error(
        'Clear all error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.DELETE, 'notes'))
      );
      showToast('Could not clear all notes.', 'error');
    } finally {
      setClearingAll(false);
    }
  };

  // Export JSON (fetches all remaining pages before downloading)
  const handleExportJson = async () => {
    if (!user) return;
    setExporting(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'notes'), where('userId', '==', user.id))
      );
      const allDecoded = (await decodeSnapshotDocs(snap.docs)).sort(
        (a, b) => b.timestamp - a.timestamp
      );
      const payload = {
        exportedAt: new Date().toISOString(),
        totalNotes: allDecoded.length,
        notes: allDecoded.map((n) => ({
          text: n.originalText,
          language: n.sourceLang,
          category: n.category,
          timestamp: new Date(n.timestamp).toISOString(),
        })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `voice-to-notes-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Exported ${allDecoded.length} notes.`);
    } catch (err) {
      showToast('Could not export notes.', 'error');
    } finally {
      setExporting(false);
    }
  };

  // Custom vocabulary actions
  const handleAddVocabulary = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !vocabInput.trim()) return;
    const incomingTerms = vocabInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (incomingTerms.length === 0) return;

    setSavingVocab(true);
    try {
      await updateVocabulary([...user.customVocabulary, ...incomingTerms]);
      setVocabInput('');
      showToast('Vocabulary updated');
    } catch {
      showToast('Could not update vocabulary.', 'error');
    } finally {
      setSavingVocab(false);
    }
  };

  const handleRemoveVocabulary = async (term: string) => {
    if (!user) return;
    try {
      await updateVocabulary(user.customVocabulary.filter((t) => t !== term));
    } catch {
      showToast('Could not remove term.', 'error');
    }
  };

  // Copy & Share helpers
  const handleCopy = (text: string, label = 'Copied') => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => showToast(label),
        () => showToast('Copy failed', 'error')
      );
    } else {
      showToast('Clipboard unavailable', 'error');
    }
  };

  const handleShare = async (text: string, langName: string, category: string) => {
    const shareText = `[${category}${langName ? ` · ${langName}` : ''}]\n${text}`;
    if (navigator.share) {
      try {
        await navigator.share({ text: shareText });
        return;
      } catch {
        // user canceled or unsupported
      }
    }
    handleCopy(shareText, 'Note copied for sharing');
  };

  const handleSignOut = async () => {
    stopAudio();
    audioCacheRef.current.clear();
    await clearPersistentAudioCache();
    setNotes([]);
    setActiveNote(null);
    setCustomCategories([]);
    await logout();
  };

  // Filtered notes & matched category for Clear <Category>
  const normalizedNotesQuery = notesSearch.trim().toLowerCase();
  const matchedCategoryForClear = useMemo(() => {
    if (!normalizedNotesQuery) return null;
    return (
      allCategories.find((c) => c.name.toLowerCase() === normalizedNotesQuery)?.name ?? null
    );
  }, [allCategories, normalizedNotesQuery]);

  const filteredNotes = useMemo(() => {
    if (!normalizedNotesQuery) return notes;
    return notes.filter(
      (n) =>
        n.originalText.toLowerCase().includes(normalizedNotesQuery) ||
        n.category.toLowerCase().includes(normalizedNotesQuery) ||
        n.sourceLang.toLowerCase().includes(normalizedNotesQuery)
    );
  }, [notes, normalizedNotesQuery]);

  // Filtered categories
  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    if (!q) return allCategories;
    return allCategories.filter((c) => c.name.toLowerCase().includes(q));
  }, [allCategories, categorySearch]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const n of notes) {
      const k = n.category.toLowerCase();
      counts[k] = (counts[k] || 0) + 1;
    }
    return counts;
  }, [notes]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f8f7f4] dark:bg-[#161514]">
        <Loader2 className="size-6 animate-spin text-[#c84b31]" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  const displayDraftText = liveDraft || previewDraft;
  const activeText = displayDraftText || activeNote?.originalText || '';
  const activeIsRtl = isRtlScript(activeText);

  const navItems: Array<{ id: AppTab; label: string; icon: typeof Mic }> = [
    { id: 'record', label: 'Record', icon: Mic },
    { id: 'notes', label: 'Notes', icon: BookOpen },
    { id: 'categories', label: 'Categories', icon: FolderOpen },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const handleClearMatchedCategory = async () => {
    if (!matchedCategoryForClear) return;
    try {
      const count = await deleteNotesByCategory(matchedCategoryForClear);
      setNotesSearch('');
      showToast(
        count > 0
          ? `Cleared ${count} note${count === 1 ? '' : 's'} from ${matchedCategoryForClear}.`
          : `No notes found in ${matchedCategoryForClear}.`
      );
    } catch {
      showToast('Could not clear category notes.', 'error');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f7f4] dark:bg-[#161514] text-[#202020] dark:text-[#f8f7f4] pb-20 md:pb-10">
      {/* Top Editorial Bar */}
      <header className="sticky top-0 z-30 border-b border-[#202020]/10 dark:border-[#f8f7f4]/10 bg-[#f8f7f4]/92 dark:bg-[#161514]/92 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('record')}
            className="flex items-center gap-2.5 text-left shrink-0"
          >
            <div className="size-8 rounded-lg bg-[#c84b31] text-[#f8f7f4] flex items-center justify-center">
              <Mic className="size-4" />
            </div>
            <span
              className="text-lg font-bold tracking-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Voice to Notes
            </span>
          </button>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1" aria-label="Primary">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'bg-[#202020] text-[#f8f7f4] dark:bg-[#f8f7f4] dark:text-[#202020]'
                      : 'text-[#202020]/65 dark:text-[#f8f7f4]/65 hover:text-[#202020] dark:hover:text-[#f8f7f4] hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/8'
                  }`}
                >
                  <Icon className="size-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="p-2 rounded-lg text-[#202020]/70 dark:text-[#f8f7f4]/70 hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="size-9 rounded-full bg-[#202020] dark:bg-[#f8f7f4] text-[#f8f7f4] dark:text-[#202020] text-xs font-bold flex items-center justify-center shrink-0"
              title={user.name || user.email}
            >
              {getInitials(user.name, user.email)}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-6 sm:pt-8">
        <AnimatePresence mode="wait">
          {/* ==================== RECORD STUDIO ==================== */}
          {activeTab === 'record' && (
            <motion.section
              key="record"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-6"
            >
              {/* Heading */}
              <div className="space-y-1">
                <h1
                  className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Speak naturally. Capture clearly.
                </h1>
                <p className="text-sm text-[#202020]/62 dark:text-[#f8f7f4]/62">
                  Auto-transcribed, cleaned up, and filed into your library in seconds.
                </p>
              </div>

              {/* Single 5-Column Language Picker (prevents Pashto clipping on mobile) */}
              <div
                className="grid grid-cols-5 gap-0.5 sm:gap-1 p-1 rounded-xl bg-[#202020]/6 dark:bg-[#f8f7f4]/8 border border-[#202020]/8 dark:border-[#f8f7f4]/10"
                role="radiogroup"
                aria-label="Spoken language"
              >
                {LANGUAGE_OPTIONS.map((opt) => {
                  const active = selectedLang === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSelectedLang(opt.value)}
                      className={`py-2 px-1 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold transition-all text-center whitespace-nowrap truncate min-h-[38px] ${
                        active
                          ? 'bg-[#202020] text-[#f8f7f4] dark:bg-[#f8f7f4] dark:text-[#202020] shadow-xs'
                          : 'text-[#202020]/68 dark:text-[#f8f7f4]/68 hover:text-[#202020] dark:hover:text-[#f8f7f4]'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* 2-Column Editorial Studio */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left: Preview Canvas */}
                <div className="lg:col-span-8 editorial-card rounded-2xl p-6 sm:p-7 flex flex-col justify-between min-h-[320px]">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2 text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                        {isRecording ? (
                          <span className="font-semibold text-[#c84b31]">Listening live</span>
                        ) : processingStage !== 'idle' ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#c84b31]">
                            <Loader2 className="size-3.5 animate-spin" />
                            {processingStage === 'transcribing'
                              ? 'Transcribing audio'
                              : processingStage === 'polishing'
                              ? 'Polishing & filing'
                              : 'Saving note'}
                          </span>
                        ) : activeNote ? (
                          <>
                            <span className="font-semibold text-[#c84b31]">
                              {activeNote.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{activeNote.sourceLang}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              style={{
                                fontFamily: 'var(--font-mono)',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {new Date(activeNote.timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </>
                        ) : (
                          <span>Ready to capture your first note</span>
                        )}
                      </div>

                      {activeNote && !isRecording && processingStage === 'idle' && (
                        <select
                          value={activeNote.category}
                          onChange={(e) =>
                            void handleUpdateNote(activeNote, {
                              text: activeNote.originalText,
                              category: e.target.value,
                            })
                          }
                          aria-label="Note category"
                          className="editorial-input rounded-lg px-2.5 py-1 text-xs font-semibold min-h-[32px]"
                        >
                          {categoryOptions.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {activeText ? (
                      <p
                        dir={activeIsRtl ? 'rtl' : 'auto'}
                        style={activeIsRtl ? { fontFamily: 'var(--font-rtl)' } : undefined}
                        className={`font-medium text-[#202020] dark:text-[#f8f7f4] break-words ${
                          activeIsRtl
                            ? 'text-xl sm:text-2xl leading-[1.9] text-right'
                            : 'text-lg sm:text-xl leading-relaxed'
                        } ${displayDraftText ? 'opacity-75' : ''}`}
                      >
                        {activeText}
                      </p>
                    ) : (
                      <div className="py-12 space-y-2">
                        <p
                          className="text-xl sm:text-2xl font-medium text-[#202020]/30 dark:text-[#f8f7f4]/30"
                          style={{ fontFamily: 'var(--font-display)' }}
                        >
                          {isRecording
                            ? 'Go ahead, I am listening...'
                            : 'Tap the record button or type a note below.'}
                        </p>
                        <p className="text-xs text-[#202020]/48 dark:text-[#f8f7f4]/48">
                          Supports English, Urdu (اردو), Italian, and Pashto (پښتو).
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Active Note Action Bar */}
                  {activeNote && !isRecording && processingStage === 'idle' && (
                    <div className="pt-5 mt-6 border-t border-[#202020]/8 dark:border-[#f8f7f4]/10 flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() =>
                          void toggleAudio(
                            activeNote.originalText,
                            activeNote.sourceLang,
                            `active-${activeNote.id}`
                          )
                        }
                        disabled={loadingAudioKey === `active-${activeNote.id}`}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] transition-colors disabled:opacity-60 ${
                          playingKey === `active-${activeNote.id}`
                            ? 'bg-[#c84b31] text-[#f8f7f4]'
                            : 'bg-[#202020]/6 dark:bg-[#f8f7f4]/10 hover:bg-[#202020]/12 dark:hover:bg-[#f8f7f4]/16'
                        }`}
                      >
                        {loadingAudioKey === `active-${activeNote.id}` ? (
                          <Loader2 className="size-3.5 animate-spin text-[#c84b31]" />
                        ) : playingKey === `active-${activeNote.id}` ? (
                          <Square className="size-3 fill-current" />
                        ) : (
                          <Volume2 className="size-3.5" />
                        )}
                        {loadingAudioKey === `active-${activeNote.id}`
                          ? 'Loading'
                          : playingKey === `active-${activeNote.id}`
                          ? 'Stop'
                          : 'Listen'}
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            handleCopy(activeNote.originalText, 'Note copied');
                            setCopiedActive(true);
                            setTimeout(() => setCopiedActive(false), 1400);
                          }}
                          className="p-2 rounded-lg text-[#202020]/60 dark:text-[#f8f7f4]/60 hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10 min-h-[38px] min-w-[38px] flex items-center justify-center"
                          title="Copy note"
                          aria-label="Copy note"
                        >
                          {copiedActive ? (
                            <Check className="size-4 text-[#c84b31]" />
                          ) : (
                            <Copy className="size-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleShare(
                              activeNote.originalText,
                              activeNote.sourceLang,
                              activeNote.category
                            )
                          }
                          className="p-2 rounded-lg text-[#202020]/60 dark:text-[#f8f7f4]/60 hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10 min-h-[38px] min-w-[38px] flex items-center justify-center"
                          title="Share note"
                          aria-label="Share note"
                        >
                          <Share2 className="size-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteNote(activeNote.id)}
                          className="p-2 rounded-lg text-[#202020]/60 dark:text-[#f8f7f4]/60 hover:text-[#c84b31] hover:bg-[#c84b31]/10 min-h-[38px] min-w-[38px] flex items-center justify-center"
                          title="Delete note"
                          aria-label="Delete note"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: #202020 Dark Recorder Console */}
                <div className="lg:col-span-4 rounded-2xl bg-[#202020] text-[#f8f7f4] p-6 flex flex-col justify-between gap-6 border border-[#202020]">
                  <div className="space-y-4 text-center pt-2">
                    {/* Animated acoustic bars */}
                    <div className="flex items-end justify-center gap-1.5 h-12" aria-hidden="true">
                      {[16, 28, 42, 24, 38, 20, 34, 14].map((h, i) => (
                        <motion.span
                          key={i}
                          animate={
                            isRecording
                              ? { height: [10, h, 14] }
                              : processingStage !== 'idle'
                              ? { height: [12, 22, 12], opacity: [0.5, 1, 0.5] }
                              : { height: Math.max(8, Math.round(h * 0.32)), opacity: 0.45 }
                          }
                          transition={
                            isRecording || processingStage !== 'idle'
                              ? {
                                  repeat: Infinity,
                                  duration: 0.75 + (i % 3) * 0.2,
                                  ease: 'easeInOut',
                                }
                              : { duration: 0.2 }
                          }
                          className="w-1.5 rounded-full bg-[#c84b31]"
                        />
                      ))}
                    </div>

                    <div>
                      <p
                        className="text-2xl font-medium tracking-wider"
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {formatDuration(recordingSeconds)}
                      </p>
                      <p className="text-xs text-[#f8f7f4]/55 mt-1">
                        {isRecording
                          ? 'Recording in progress'
                          : processingStage === 'transcribing'
                          ? 'Transcribing speech...'
                          : processingStage === 'polishing'
                          ? 'Cleaning & categorizing...'
                          : processingStage === 'saving'
                          ? 'Saving compact note...'
                          : smartCleanup
                          ? 'Smart cleanup enabled'
                          : 'Raw dictation mode'}
                      </p>
                    </div>

                    {/* Primary Record / Stop / Cancel */}
                    <div className="flex items-center justify-center gap-3 pt-1">
                      {isRecording && (
                        <button
                          type="button"
                          onClick={cancelRecording}
                          className="px-3.5 py-2.5 rounded-xl bg-[#f8f7f4]/10 hover:bg-[#f8f7f4]/18 text-xs font-semibold text-[#f8f7f4] min-h-[46px]"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={isRecording ? stopRecording : () => void startRecording()}
                        disabled={processingStage !== 'idle'}
                        className={`inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold min-h-[50px] transition-colors disabled:opacity-55 ${
                          isRecording
                            ? 'bg-[#f8f7f4] text-[#202020] hover:bg-[#f8f7f4]/90'
                            : 'bg-[#c84b31] text-[#f8f7f4] hover:bg-[#b14028]'
                        }`}
                      >
                        {processingStage !== 'idle' ? (
                          <>
                            <Loader2 className="size-4 animate-spin" />
                            Working
                          </>
                        ) : isRecording ? (
                          <>
                            <Square className="size-3.5 fill-current" />
                            Stop & Save
                          </>
                        ) : (
                          <>
                            <Mic className="size-4" />
                            Start Recording
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Typed Note Quick Input */}
                  <form
                    onSubmit={handleTypedSubmit}
                    className="pt-4 border-t border-[#f8f7f4]/12 space-y-2"
                  >
                    <label htmlFor="typed-note-input" className="sr-only">
                      Type a note instead
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="typed-note-input"
                        type="text"
                        value={typedInput}
                        onChange={(e) => setTypedInput(e.target.value)}
                        placeholder="Or type a quick note..."
                        maxLength={4999}
                        dir={isRtlScript(typedInput) ? 'rtl' : 'auto'}
                        className="flex-1 bg-[#f8f7f4]/8 border border-[#f8f7f4]/15 rounded-xl px-3.5 py-2.5 text-xs text-[#f8f7f4] placeholder:text-[#f8f7f4]/40 focus:outline-none focus:border-[#c84b31] min-h-[42px]"
                      />
                      <button
                        type="submit"
                        disabled={!typedInput.trim() || processingStage !== 'idle' || isRecording}
                        aria-label="Save typed note"
                        className="size-[42px] rounded-xl bg-[#c84b31] hover:bg-[#b14028] text-[#f8f7f4] flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors"
                      >
                        <Send className="size-4" />
                      </button>
                    </div>
                  </form>
                </div>
              </div>

              {/* Recent Notes Strip */}
              {notes.length > 0 && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#202020]/55 dark:text-[#f8f7f4]/55">
                      Recent Captures
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('notes')}
                      className="text-xs font-semibold text-[#c84b31] hover:underline"
                    >
                      View all ({notes.length}
                      {hasMoreNotes ? '+' : ''})
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {notes.slice(0, 4).map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        categoryOptions={categoryOptions}
                        displayCategoryName={note.category}
                        isPlayingAudio={playingKey === note.id}
                        isLoadingAudio={loadingAudioKey === note.id}
                        onToggleAudio={(t, l, k) => void toggleAudio(t, l, k)}
                        onCopy={handleCopy}
                        onShare={(t, l, c) => void handleShare(t, l, c)}
                        onUpdate={handleUpdateNote}
                        onDelete={handleDeleteNote}
                      />
                    ))}
                  </div>
                </div>
              )}
            </motion.section>
          )}

          {/* ==================== NOTES GALLERY ==================== */}
          {activeTab === 'notes' && (
            <motion.section
              key="notes"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              <div className="flex items-end justify-between gap-4 flex-wrap">
                <div className="space-y-1">
                  <h1
                    className="text-3xl font-bold tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Your Notes
                  </h1>
                  <p className="text-sm text-[#202020]/60 dark:text-[#f8f7f4]/60">
                    {notes.length} note{notes.length === 1 ? '' : 's'} loaded
                    {usingFallbackQuery ? '' : hasMoreNotes ? ' · more available' : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {matchedCategoryForClear && (
                    <button
                      type="button"
                      onClick={() => void handleClearMatchedCategory()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#c84b31] text-[#f8f7f4] hover:bg-[#b14028] min-h-[38px]"
                    >
                      <Trash2 className="size-3.5" />
                      Clear {matchedCategoryForClear}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => user && void loadNotesPage(user.id)}
                    disabled={notesLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold editorial-input hover:bg-[#202020]/5 dark:hover:bg-[#f8f7f4]/8 min-h-[38px] disabled:opacity-60"
                  >
                    <RefreshCw className={`size-3.5 ${notesLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="size-4 text-[#202020]/45 dark:text-[#f8f7f4]/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={notesSearch}
                  onChange={(e) => setNotesSearch(e.target.value)}
                  placeholder="Search loaded notes by text, language, or category..."
                  className="editorial-input w-full rounded-xl pl-10 pr-9 py-2.5 text-sm min-h-[44px]"
                />
                {notesSearch && (
                  <button
                    type="button"
                    onClick={() => setNotesSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#202020]/50 dark:text-[#f8f7f4]/50 hover:text-[#202020] dark:hover:text-[#f8f7f4]"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>

              {notesLoading ? (
                <div className="py-16 flex justify-center">
                  <Loader2 className="size-6 animate-spin text-[#c84b31]" />
                </div>
              ) : filteredNotes.length === 0 ? (
                <div className="editorial-card rounded-2xl p-10 text-center space-y-3">
                  <p
                    className="text-lg font-semibold"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {notesSearch ? 'No matching notes' : 'No notes yet'}
                  </p>
                  <p className="text-sm text-[#202020]/58 dark:text-[#f8f7f4]/58">
                    {notesSearch
                      ? 'Try another search term or load older notes.'
                      : 'Record your first voice note from the studio.'}
                  </p>
                  {!notesSearch && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('record')}
                      className="btn-accent px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-2 min-h-[42px]"
                    >
                      <Mic className="size-4" />
                      Go to Studio
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <AnimatePresence>
                      {filteredNotes.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          categoryOptions={categoryOptions}
                          displayCategoryName={note.category}
                          isPlayingAudio={playingKey === note.id}
                          isLoadingAudio={loadingAudioKey === note.id}
                          onToggleAudio={(t, l, k) => void toggleAudio(t, l, k)}
                          onCopy={handleCopy}
                          onShare={(t, l, c) => void handleShare(t, l, c)}
                          onUpdate={handleUpdateNote}
                          onDelete={handleDeleteNote}
                        />
                      ))}
                    </AnimatePresence>
                  </div>

                  {hasMoreNotes && lastDocCursor && (
                    <div className="pt-2 flex justify-center">
                      <button
                        type="button"
                        onClick={() =>
                          user && void loadNotesPage(user.id, { append: true, cursor: lastDocCursor })
                        }
                        disabled={loadingMoreNotes}
                        className="editorial-input px-5 py-2.5 rounded-xl text-xs font-semibold hover:bg-[#202020]/5 dark:hover:bg-[#f8f7f4]/8 inline-flex items-center gap-2 min-h-[42px] disabled:opacity-60"
                      >
                        {loadingMoreNotes && <Loader2 className="size-3.5 animate-spin text-[#c84b31]" />}
                        Load older notes
                      </button>
                    </div>
                  )}
                </>
              )}
            </motion.section>
          )}

          {/* ==================== CATEGORIES ==================== */}
          {activeTab === 'categories' && (
            <motion.section
              key="categories"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-5"
            >
              <div className="flex items-end justify-between gap-4 flex-wrap">
                <div className="space-y-1">
                  <h1
                    className="text-3xl font-bold tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Categories
                  </h1>
                  <p className="text-sm text-[#202020]/60 dark:text-[#f8f7f4]/60">
                    Organize captured notes into default and custom collections.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddCategory(true)}
                  className="btn-accent px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 min-h-[40px]"
                >
                  <Plus className="size-4" />
                  Add Category
                </button>
              </div>

              <div className="relative">
                <Search className="size-4 text-[#202020]/45 dark:text-[#f8f7f4]/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={categorySearch}
                  onChange={(e) => setCategorySearch(e.target.value)}
                  placeholder="Search categories..."
                  className="editorial-input w-full rounded-xl pl-10 pr-9 py-2.5 text-sm min-h-[44px]"
                />
                {categorySearch && (
                  <button
                    type="button"
                    onClick={() => setCategorySearch('')}
                    aria-label="Clear category search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#202020]/50 dark:text-[#f8f7f4]/50"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredCategories.map((cat) => {
                  const count = categoryCounts[cat.name.toLowerCase()] || 0;
                  const customObj = cat.isCustom
                    ? customCategories.find((c) => c.id === cat.docId)
                    : undefined;
                  return (
                    <div
                      key={cat.docId}
                      className="editorial-card rounded-2xl p-5 flex items-start justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setNotesSearch(cat.name);
                          setActiveTab('notes');
                        }}
                        className="flex items-start gap-3.5 text-left flex-1 min-w-0"
                      >
                        <div
                          className={`size-10 rounded-xl flex items-center justify-center shrink-0 ${
                            CATEGORY_ICON_COLORS[cat.color]
                          }`}
                        >
                          {renderCategoryIcon(cat.icon)}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-sm truncate">{cat.name}</p>
                          <p className="text-xs text-[#202020]/55 dark:text-[#f8f7f4]/55 mt-0.5">
                            {count} loaded note{count === 1 ? '' : 's'}
                            {cat.isCustom ? ' · Custom' : ''}
                          </p>
                        </div>
                      </button>

                      {customObj && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteCategory(customObj)}
                          disabled={deletingCategoryId === customObj.id}
                          aria-label={`Delete ${customObj.name}`}
                          title="Delete category and its notes"
                          className="p-2 rounded-lg text-[#202020]/45 dark:text-[#f8f7f4]/45 hover:text-[#c84b31] hover:bg-[#c84b31]/10 min-h-[36px] min-w-[36px] flex items-center justify-center disabled:opacity-50"
                        >
                          {deletingCategoryId === customObj.id ? (
                            <Loader2 className="size-4 animate-spin text-[#c84b31]" />
                          ) : (
                            <Trash2 className="size-4" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </motion.section>
          )}

          {/* ==================== SETTINGS ==================== */}
          {activeTab === 'settings' && (
            <motion.section
              key="settings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-6 max-w-2xl"
            >
              <div className="space-y-1">
                <h1
                  className="text-3xl font-bold tracking-tight"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Settings
                </h1>
                <p className="text-sm text-[#202020]/60 dark:text-[#f8f7f4]/60">
                  Manage voice preferences, custom vocabulary, and stored data.
                </p>
              </div>

              {/* Account Card */}
              <div className="editorial-card rounded-2xl p-5 flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5">
                  <div className="size-12 rounded-full bg-[#202020] dark:bg-[#f8f7f4] text-[#f8f7f4] dark:text-[#202020] font-bold text-sm flex items-center justify-center shrink-0">
                    {getInitials(user.name, user.email)}
                  </div>
                  <div>
                    <p className="font-semibold text-sm">{user.name}</p>
                    <p className="text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                      {user.email || user.phoneNumber}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold editorial-input hover:text-[#c84b31] min-h-[38px]"
                >
                  <LogOut className="size-3.5" />
                  Sign Out
                </button>
              </div>

              {/* Capture & Appearance */}
              <div className="editorial-card rounded-2xl divide-y divide-[#202020]/8 dark:divide-[#f8f7f4]/10">
                <div className="p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold">Appearance</p>
                    <p className="text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                      Switch between warm paper light and ink dark mode.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDarkMode((v) => !v)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold editorial-input min-h-[38px]"
                  >
                    {darkMode ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
                    {darkMode ? 'Light' : 'Dark'}
                  </button>
                </div>

                <div className="p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold flex items-center gap-1.5">
                      <Sparkles className="size-3.5 text-[#c84b31]" />
                      Smart Cleanup
                    </p>
                    <p className="text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                      Remove filler words and polish punctuation automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={smartCleanup}
                    onClick={() => setSmartCleanup((v) => !v)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      smartCleanup ? 'bg-[#c84b31]' : 'bg-[#202020]/20 dark:bg-[#f8f7f4]/20'
                    }`}
                  >
                    <span
                      className={`block size-5 rounded-full bg-[#f8f7f4] transition-transform ${
                        smartCleanup ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold flex items-center gap-1.5">
                      {autoSpeak ? (
                        <Volume2 className="size-3.5 text-[#c84b31]" />
                      ) : (
                        <VolumeX className="size-3.5 text-[#202020]/55 dark:text-[#f8f7f4]/55" />
                      )}
                      Auto Read-Aloud
                    </p>
                    <p className="text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                      Play back newly captured notes automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoSpeak}
                    onClick={() => setAutoSpeak((v) => !v)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 shrink-0 ${
                      autoSpeak ? 'bg-[#c84b31]' : 'bg-[#202020]/20 dark:bg-[#f8f7f4]/20'
                    }`}
                  >
                    <span
                      className={`block size-5 rounded-full bg-[#f8f7f4] transition-transform ${
                        autoSpeak ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-5 space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <p className="text-sm font-semibold">Playback Voice</p>
                      <p className="text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                        Used when reading notes aloud (cached locally).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void toggleAudio(
                          'Hello, this is a preview of your selected voice.',
                          'English',
                          'voice-preview'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold editorial-input min-h-[34px]"
                    >
                      {playingKey === 'voice-preview' ? (
                        <Square className="size-3 fill-current text-[#c84b31]" />
                      ) : (
                        <Volume2 className="size-3.5" />
                      )}
                      {playingKey === 'voice-preview' ? 'Stop' : 'Preview'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {VOICE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setVoicePreset(preset)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[36px] ${
                          voicePreset === preset
                            ? 'bg-[#202020] text-[#f8f7f4] dark:bg-[#f8f7f4] dark:text-[#202020]'
                            : 'editorial-input'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Custom Vocabulary */}
              <div className="editorial-card rounded-2xl p-5 space-y-4">
                <div>
                  <p className="text-sm font-semibold">Custom Vocabulary</p>
                  <p className="text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
                    Add names, brands, or technical terms separated by commas to improve transcription accuracy.
                  </p>
                </div>

                <form onSubmit={handleAddVocabulary} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={vocabInput}
                    onChange={(e) => setVocabInput(e.target.value)}
                    placeholder="e.g., Peshawar, Lahore, Faisal"
                    className="editorial-input flex-1 rounded-xl px-3.5 py-2 text-sm min-h-[42px]"
                  />
                  <button
                    type="submit"
                    disabled={savingVocab || !vocabInput.trim()}
                    className="btn-ink px-4 py-2 rounded-xl text-xs font-semibold min-h-[42px] disabled:opacity-50"
                  >
                    {savingVocab ? 'Saving' : 'Add'}
                  </button>
                </form>

                {user.customVocabulary.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {user.customVocabulary.map((term) => (
                      <span
                        key={term}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-[#202020]/6 dark:bg-[#f8f7f4]/10"
                      >
                        {term}
                        <button
                          type="button"
                          onClick={() => void handleRemoveVocabulary(term)}
                          aria-label={`Remove ${term}`}
                          className="text-[#202020]/45 dark:text-[#f8f7f4]/45 hover:text-[#c84b31]"
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Data Management */}
              <div className="editorial-card rounded-2xl p-5 flex items-center justify-between gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleExportJson()}
                  disabled={exporting}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold editorial-input min-h-[42px] disabled:opacity-60"
                >
                  {exporting ? (
                    <Loader2 className="size-3.5 animate-spin text-[#c84b31]" />
                  ) : (
                    <Download className="size-3.5" />
                  )}
                  Export JSON
                </button>

                <button
                  type="button"
                  onClick={() => setShowClearAllModal(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-[#c84b31] bg-[#c84b31]/10 hover:bg-[#c84b31]/18 min-h-[42px]"
                >
                  <Trash2 className="size-3.5" />
                  Clear All Data
                </button>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-16 border-t border-[#202020]/10 dark:border-[#f8f7f4]/10 bg-[#f8f7f4]/96 dark:bg-[#161514]/96 backdrop-blur-md grid grid-cols-4"
        aria-label="Mobile navigation"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                active ? 'text-[#c84b31]' : 'text-[#202020]/55 dark:text-[#f8f7f4]/55'
              }`}
            >
              <Icon className="size-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Add Category Modal */}
      <AnimatePresence>
        {showAddCategory && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#202020]/55 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowAddCategory(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="editorial-card rounded-2xl w-full max-w-sm p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h2
                  className="text-xl font-bold"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  New Category
                </h2>
                <button
                  type="button"
                  onClick={() => setShowAddCategory(false)}
                  aria-label="Close modal"
                  className="p-1.5 rounded-lg text-[#202020]/50 dark:text-[#f8f7f4]/50"
                >
                  <X className="size-4" />
                </button>
              </div>

              <form onSubmit={handleAddCategory} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="category-name" className="text-xs font-semibold">
                    Name
                  </label>
                  <input
                    id="category-name"
                    type="text"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="e.g., Family, Work, Reminders"
                    maxLength={60}
                    autoFocus
                    required
                    className="editorial-input w-full rounded-xl px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-semibold">Accent Tone</p>
                  <div className="flex flex-wrap gap-2">
                    {(['slate', 'amber', 'rose'] as CategoryColor[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewCategoryColor(c)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition-colors ${
                          newCategoryColor === c
                            ? 'border-[#c84b31] bg-[#c84b31]/12 text-[#c84b31]'
                            : 'border-[#202020]/12 dark:border-[#f8f7f4]/15'
                        }`}
                      >
                        {c === 'slate' ? 'Ink' : c === 'amber' ? 'Terracotta' : 'Rust'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddCategory(false)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold editorial-input min-h-[40px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingCategory || !newCategoryName.trim()}
                    className="btn-accent px-5 py-2 rounded-xl text-xs font-semibold min-h-[40px] disabled:opacity-60"
                  >
                    {creatingCategory ? 'Creating...' : 'Create'}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Clear All Data Confirmation Modal */}
      <AnimatePresence>
        {showClearAllModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#202020]/55 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => !clearingAll && setShowClearAllModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="editorial-card rounded-2xl w-full max-w-sm p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="size-10 rounded-xl bg-[#c84b31]/12 text-[#c84b31] flex items-center justify-center shrink-0">
                  <AlertCircle className="size-5" />
                </div>
                <div className="space-y-1">
                  <h2
                    className="text-lg font-bold"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Clear all notes?
                  </h2>
                  <p className="text-xs text-[#202020]/62 dark:text-[#f8f7f4]/62 leading-relaxed">
                    This permanently deletes all of your notes from the database and clears cached audio on this device.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => setShowClearAllModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold editorial-input min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => void handleClearAllData()}
                  className="btn-accent px-5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 min-h-[40px] disabled:opacity-60"
                >
                  {clearingAll && <Loader2 className="size-3.5 animate-spin" />}
                  Delete Everything
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Inline Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            role="status"
            className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-semibold shadow-lg whitespace-nowrap ${
              toast.tone === 'error'
                ? 'bg-[#c84b31] text-[#f8f7f4]'
                : 'bg-[#202020] text-[#f8f7f4] dark:bg-[#f8f7f4] dark:text-[#202020]'
            }`}
          >
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
