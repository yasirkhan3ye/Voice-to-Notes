import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  db,
  doc,
  setDoc,
  updateDoc,
  getDoc,
  ConfirmationResult,
  buildFirestoreErrorInfo,
  OperationType,
} from '../firebase';
import { serverTimestamp } from 'firebase/firestore';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phoneNumber?: string;
  customVocabulary: string[];
}

interface AuthContextType {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, name: string) => Promise<void>;
  logout: () => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  loginWithPhone: (phoneNumber: string, recaptchaVerifier: RecaptchaVerifier) => Promise<ConfirmationResult>;
  updateVocabulary: (terms: string[]) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const sanitizeVocabulary = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().slice(0, 60))
        .filter(Boolean)
    )
  ).slice(0, 100);
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadUserProfile = useCallback(async (firebaseUser: typeof auth.currentUser) => {
    if (!firebaseUser) {
      setUser(null);
      return;
    }

    const fallbackProfile: UserProfile = {
      id: firebaseUser.uid,
      email: firebaseUser.email || '',
      name: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'User').slice(0, 99),
      phoneNumber: firebaseUser.phoneNumber || '',
      customVocabulary: [],
    };

    try {
      const userRef = doc(db, 'users', firebaseUser.uid);
      const userDoc = await getDoc(userRef);

      if (!userDoc.exists()) {
        const newUser = {
          id: fallbackProfile.id,
          email: fallbackProfile.email,
          phoneNumber: fallbackProfile.phoneNumber || '',
          name: fallbackProfile.name,
          customVocabulary: [],
          createdAt: serverTimestamp(),
        };
        await setDoc(userRef, newUser);
        setUser(fallbackProfile);
      } else {
        const data = userDoc.data() as Record<string, unknown>;
        setUser({
          id: typeof data.id === 'string' ? data.id : fallbackProfile.id,
          email: typeof data.email === 'string' ? data.email : fallbackProfile.email,
          name: typeof data.name === 'string' && data.name.trim() ? data.name : fallbackProfile.name,
          phoneNumber:
            typeof data.phoneNumber === 'string' ? data.phoneNumber : fallbackProfile.phoneNumber,
          customVocabulary: sanitizeVocabulary(data.customVocabulary),
        });
      }
    } catch (err) {
      console.warn(
        'Firestore profile init fallback:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.GET, `users/${firebaseUser.uid}`))
      );
      setUser(fallbackProfile);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      try {
        await loadUserProfile(firebaseUser);
      } finally {
        setLoading(false);
      }
    });
    return () => unsubscribe();
  }, [loadUserProfile]);

  const refreshUser = async () => {
    if (auth.currentUser) {
      await loadUserProfile(auth.currentUser);
    }
  };

  const updateVocabulary = async (terms: string[]) => {
    if (!user) return;
    const cleaned = sanitizeVocabulary(terms);
    await updateDoc(doc(db, 'users', user.id), {
      customVocabulary: cleaned,
    });
    setUser((prev) => (prev ? { ...prev, customVocabulary: cleaned } : prev));
  };

  const login = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email, password);
  };

  const signup = async (email: string, password: string, name: string) => {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const safeName = (name.trim() || 'User').slice(0, 99);
    await setDoc(doc(db, 'users', userCredential.user.uid), {
      id: userCredential.user.uid,
      email: email.trim(),
      phoneNumber: '',
      name: safeName,
      customVocabulary: [],
      createdAt: serverTimestamp(),
    });
    setUser({
      id: userCredential.user.uid,
      email: email.trim(),
      name: safeName,
      phoneNumber: '',
      customVocabulary: [],
    });
  };

  const logout = async () => {
    await signOut(auth);
  };

  const loginWithGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error: any) {
      console.error('Google Login Error:', error);
      if (typeof error?.message === 'string' && error.message.includes('deleted_client')) {
        throw new Error('The Google OAuth client is misconfigured. Please contact support.');
      }
      throw error;
    }
  };

  const loginWithPhone = async (phoneNumber: string, recaptchaVerifier: RecaptchaVerifier) => {
    return await signInWithPhoneNumber(auth, phoneNumber, recaptchaVerifier);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        signup,
        logout,
        loginWithGoogle,
        loginWithPhone,
        updateVocabulary,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
