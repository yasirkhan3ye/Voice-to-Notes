export type Category = string;

export type CategoryColor = 'blue' | 'purple' | 'amber' | 'rose' | 'emerald' | 'indigo' | 'pink' | 'slate';

export interface CustomCategory {
  id: string;
  userId: string;
  name: string;
  color: CategoryColor;
  createdAt?: unknown;
}

export interface TranslationNote {
  id: string;
  userId: string;
  originalText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
  category: Category;
  timestamp: number;
}

export interface Language {
  code: string;
  name: string;
}

export const AUTO_DETECT_LANG = 'Auto-Detect';

export const SUPPORTED_LANGUAGES: Language[] = [
  { code: 'en', name: 'English' },
  { code: 'ur', name: 'Urdu' },
  { code: 'it', name: 'Italian' },
  { code: 'ps', name: 'Pashto' },
];

export const DEFAULT_CATEGORIES: Array<{ id: string; name: string; icon: string; color: CategoryColor }> = [
  { id: 'General', name: 'General', icon: 'Grid', color: 'slate' },
  { id: 'Greetings', name: 'Greetings', icon: 'MessageSquare', color: 'emerald' },
  { id: 'Travel', name: 'Travel', icon: 'Plane', color: 'blue' },
  { id: 'Dining', name: 'Dining', icon: 'Utensils', color: 'amber' },
  { id: 'Business', name: 'Business', icon: 'Briefcase', color: 'purple' },
  { id: 'Shopping', name: 'Shopping', icon: 'ShoppingBag', color: 'pink' },
  { id: 'Emergency', name: 'Emergency', icon: 'PlusSquare', color: 'rose' },
  { id: 'Technical', name: 'Technical', icon: 'Cpu', color: 'indigo' },
];

// Harmonized strictly to the #f8f7f4 / #202020 / #c84b31 editorial palette
export const CATEGORY_ICON_COLORS: Record<CategoryColor, string> = {
  blue: 'bg-[#202020]/6 dark:bg-[#f8f7f4]/10 text-[#202020] dark:text-[#f8f7f4]',
  purple: 'bg-[#202020]/6 dark:bg-[#f8f7f4]/10 text-[#202020] dark:text-[#f8f7f4]',
  amber: 'bg-[#c84b31]/12 dark:bg-[#c84b31]/20 text-[#c84b31]',
  rose: 'bg-[#c84b31]/15 dark:bg-[#c84b31]/25 text-[#c84b31]',
  emerald: 'bg-[#202020]/6 dark:bg-[#f8f7f4]/10 text-[#202020] dark:text-[#f8f7f4]',
  indigo: 'bg-[#202020]/6 dark:bg-[#f8f7f4]/10 text-[#202020] dark:text-[#f8f7f4]',
  pink: 'bg-[#c84b31]/10 dark:bg-[#c84b31]/18 text-[#c84b31]',
  slate: 'bg-[#202020]/6 dark:bg-[#f8f7f4]/10 text-[#202020] dark:text-[#f8f7f4]',
};

export const CATEGORY_COLOR_BADGE: Record<CategoryColor, string> = {
  blue: 'text-[#202020]',
  purple: 'text-[#202020]',
  amber: 'text-[#c84b31]',
  rose: 'text-[#c84b31]',
  emerald: 'text-[#202020]',
  indigo: 'text-[#202020]',
  pink: 'text-[#c84b31]',
  slate: 'text-[#202020]/70',
};

export const CATEGORY_COLOR_BADGE_DARK: Record<CategoryColor, string> = {
  blue: 'text-[#f8f7f4]',
  purple: 'text-[#f8f7f4]',
  amber: 'text-[#c84b31]',
  rose: 'text-[#c84b31]',
  emerald: 'text-[#f8f7f4]',
  indigo: 'text-[#f8f7f4]',
  pink: 'text-[#c84b31]',
  slate: 'text-[#f8f7f4]/75',
};
