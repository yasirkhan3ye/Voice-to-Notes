export interface TranscribeResult {
  text: string;
}

export interface PolishedNoteResult {
  text: string;
  detectedLanguage: string;
  category: string;
}

export class TtsServiceError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'TtsServiceError';
    this.status = status;
    this.code = code;
  }
}

export const transcribeAudioBinary = async (
  audioBlob: Blob,
  mimeType: string,
  spokenLanguage: string = 'Auto-Detect',
  customVocabulary: string[] = []
): Promise<TranscribeResult> => {
  const normalizedMime = (mimeType || audioBlob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const metaHeader = encodeURIComponent(
    JSON.stringify({
      mimeType: normalizedMime,
      spokenLanguage,
      customVocabulary,
    })
  );

  const response = await fetch('/api/notes/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': normalizedMime,
      'X-Note-Meta': metaHeader,
    },
    body: audioBlob,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Could not transcribe audio.');
  }

  return {
    text: typeof data.text === 'string' ? data.text.trim() : '',
  };
};

export const polishAndCategorizeNote = async (
  text: string,
  spokenLanguage: string = 'Auto-Detect',
  cleanupEnabled: boolean = true,
  customCategories: string[] = [],
  customVocabulary: string[] = []
): Promise<PolishedNoteResult> => {
  const response = await fetch('/api/notes/polish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      spokenLanguage,
      cleanupEnabled,
      customCategories,
      customVocabulary,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || 'Could not analyze note.');
  }

  return {
    text: typeof data.text === 'string' && data.text.trim() ? data.text.trim() : text.trim(),
    detectedLanguage:
      typeof data.detectedLanguage === 'string' && data.detectedLanguage.trim()
        ? data.detectedLanguage.trim()
        : spokenLanguage === 'Auto-Detect'
        ? 'Detected'
        : spokenLanguage,
    category:
      typeof data.category === 'string' && data.category.trim() ? data.category.trim() : 'General',
  };
};

export const synthesizeSpeechBlob = async (
  text: string,
  language: string = 'English',
  voice: string = 'Kore'
): Promise<Blob> => {
  const response = await fetch('/api/notes/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      language,
      voice,
    }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new TtsServiceError(
      data?.error || 'Could not generate voice playback.',
      response.status,
      typeof data?.code === 'string' ? data.code : undefined
    );
  }

  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new TtsServiceError('Voice playback returned empty audio.', 502);
  }

  return blob;
};
