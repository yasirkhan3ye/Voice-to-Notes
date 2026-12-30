import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Volume2,
  Square,
  Copy,
  Share2,
  Pencil,
  Trash2,
  Check,
  X,
  Loader2,
} from 'lucide-react';
import type { CategoryColor, TranslationNote } from '../types';

const isRtlScript = (text: string) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);

interface NoteCardProps {
  key?: string | number;
  note: TranslationNote;
  categoryOptions: Array<{ id: string; name: string; color: CategoryColor }>;
  displayCategoryName: string;
  isPlayingAudio: boolean;
  isLoadingAudio: boolean;
  onToggleAudio: (text: string, langName: string, playKey: string) => void;
  onCopy: (text: string, label?: string) => void;
  onShare: (text: string, langName: string, category: string) => void;
  onUpdate: (note: TranslationNote, updates: { text: string; category: string }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function NoteCard({
  note,
  categoryOptions,
  displayCategoryName,
  isPlayingAudio,
  isLoadingAudio,
  onToggleAudio,
  onCopy,
  onShare,
  onUpdate,
  onDelete,
}: NoteCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(note.originalText);
  const [editCategory, setEditCategory] = useState(note.category);
  const [isSaving, setIsSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const hasLegacyTranslation =
    Boolean(note.translatedText) &&
    note.translatedText.trim().toLowerCase() !== note.originalText.trim().toLowerCase();

  const textIsRtl = isRtlScript(note.originalText);
  const transIsRtl = isRtlScript(note.translatedText);

  const handleSave = async () => {
    const trimmed = editText.trim();
    if (!trimmed) return;
    setIsSaving(true);
    try {
      await onUpdate(note, { text: trimmed, category: editCategory });
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopy = () => {
    onCopy(note.originalText, 'Note copied');
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="editorial-card rounded-2xl p-5 flex flex-col justify-between gap-4"
    >
      {isEditing ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <select
              value={editCategory}
              onChange={(e) => setEditCategory(e.target.value)}
              className="editorial-input rounded-lg px-3 py-1.5 text-xs font-semibold min-h-[36px]"
            >
              {categoryOptions.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setEditText(note.originalText);
                  setEditCategory(note.category);
                  setIsEditing(false);
                }}
                className="p-2 rounded-lg text-[#202020]/60 dark:text-[#f8f7f4]/60 hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10"
                aria-label="Cancel edit"
              >
                <X className="size-4" />
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving || !editText.trim()}
                className="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 min-h-[36px] disabled:opacity-60"
              >
                {isSaving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Save
              </button>
            </div>
          </div>

          <textarea
            dir={isRtlScript(editText) ? 'rtl' : 'auto'}
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            rows={4}
            maxLength={4999}
            style={isRtlScript(editText) ? { fontFamily: 'var(--font-rtl)' } : undefined}
            className={`editorial-input w-full rounded-xl p-3 text-sm resize-none ${
              isRtlScript(editText) ? 'leading-[1.9] text-right text-[16px]' : 'leading-relaxed'
            }`}
          />
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {/* Clean unboxed metadata line */}
            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-[#202020]/58 dark:text-[#f8f7f4]/58">
              <span className="font-semibold text-[#c84b31]">{displayCategoryName}</span>
              {note.sourceLang && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{note.sourceLang}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                {new Date(note.timestamp).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                })}{' '}
                {new Date(note.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>

            <p
              dir={textIsRtl ? 'rtl' : 'auto'}
              className={`font-medium text-[#202020] dark:text-[#f8f7f4] break-words ${
                textIsRtl ? 'leading-[1.9] text-right text-[17px]' : 'text-[15px] leading-relaxed'
              }`}
              style={textIsRtl ? { fontFamily: 'var(--font-rtl)' } : undefined}
            >
              {note.originalText}
            </p>

            {hasLegacyTranslation && (
              <p
                dir={transIsRtl ? 'rtl' : 'auto'}
                className={`text-xs text-[#202020]/55 dark:text-[#f8f7f4]/55 italic break-words ${
                  transIsRtl ? 'leading-[1.85] text-right' : 'leading-relaxed'
                }`}
                style={transIsRtl ? { fontFamily: 'var(--font-rtl)' } : undefined}
              >
                {note.translatedText}
              </p>
            )}
          </div>

          <div className="pt-3 border-t border-[#202020]/8 dark:border-[#f8f7f4]/10 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onToggleAudio(note.originalText, note.sourceLang, note.id)}
              disabled={isLoadingAudio}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[38px] disabled:opacity-60 ${
                isPlayingAudio
                  ? 'bg-[#c84b31] text-[#f8f7f4]'
                  : 'text-[#202020]/75 dark:text-[#f8f7f4]/75 hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10'
              }`}
              title={isPlayingAudio ? 'Stop playback' : 'Play voice'}
            >
              {isLoadingAudio ? (
                <Loader2 className="size-3.5 animate-spin text-[#c84b31]" />
              ) : isPlayingAudio ? (
                <Square className="size-3 fill-current" />
              ) : (
                <Volume2 className="size-3.5" />
              )}
              <span>{isLoadingAudio ? 'Loading' : isPlayingAudio ? 'Stop' : 'Play'}</span>
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleCopy}
                className="p-2 rounded-lg text-[#202020]/58 dark:text-[#f8f7f4]/58 hover:text-[#202020] dark:hover:text-[#f8f7f4] hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
                title="Copy note"
                aria-label="Copy note"
              >
                {copied ? <Check className="size-4 text-[#c84b31]" /> : <Copy className="size-4" />}
              </button>
              <button
                type="button"
                onClick={() => onShare(note.originalText, note.sourceLang, displayCategoryName)}
                className="p-2 rounded-lg text-[#202020]/58 dark:text-[#f8f7f4]/58 hover:text-[#202020] dark:hover:text-[#f8f7f4] hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
                title="Share note"
                aria-label="Share note"
              >
                <Share2 className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditText(note.originalText);
                  setEditCategory(note.category);
                  setIsEditing(true);
                }}
                className="p-2 rounded-lg text-[#202020]/58 dark:text-[#f8f7f4]/58 hover:text-[#202020] dark:hover:text-[#f8f7f4] hover:bg-[#202020]/6 dark:hover:bg-[#f8f7f4]/10 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
                title="Edit note"
                aria-label="Edit note"
              >
                <Pencil className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => void onDelete(note.id)}
                className="p-2 rounded-lg text-[#202020]/58 dark:text-[#f8f7f4]/58 hover:text-[#c84b31] hover:bg-[#c84b31]/10 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
                title="Delete note"
                aria-label="Delete note"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          </div>
        </>
      )}
    </motion.article>
  );
}
