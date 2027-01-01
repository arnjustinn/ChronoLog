import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClientError {
  type?: string;
  message?: string;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: GoogleTokenClientError) => void;
  }) => {
    requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

let gsiLoadPromise: Promise<void> | null = null;

function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In requires a browser environment.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      const checkReady = () => {
        if (window.google?.accounts?.oauth2) {
          resolve();
        } else {
          gsiLoadPromise = null;
          reject(new Error('Google Identity Services did not initialize.'));
        }
      };
      existing.addEventListener('load', checkReady, { once: true });
      existing.addEventListener(
        'error',
        () => {
          gsiLoadPromise = null;
          reject(new Error('Failed to load Google Identity Services.'));
        },
        { once: true },
      );
      // In case the script already finished loading right before we attached listeners
      setTimeout(() => {
        if (window.google?.accounts?.oauth2) {
          resolve();
        }
      }, 250);
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.oauth2) {
        resolve();
      } else {
        gsiLoadPromise = null;
        reject(new Error('Google Identity Services did not initialize.'));
      }
    };
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services.'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

/**
 * Standard Firebase popup sign-in (uses `authDomain` / `*.firebaseapp.com`).
 */
export const signInWithGooglePopup = (): Promise<UserCredential> =>
  signInWithPopup(auth, googleAuthProvider);

/**
 * Primary Google Sign-In using Google Identity Services (`accounts.google.com`)
 * exchanged directly with Firebase Auth via `signInWithCredential`.
 * Avoids `*.firebaseapp.com` so sign-in works on networks/firewalls that block Firebase Hosting domains.
 */
export function signInWithGoogle(): Promise<UserCredential> {
  const clientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId;
  if (!clientId) {
    return signInWithPopup(auth, googleAuthProvider);
  }

  return new Promise<UserCredential>((resolve, reject) => {
    const startTokenFlow = () => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        reject(new Error('Google Sign-In library could not be loaded.'));
        return;
      }

      let settled = false;
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile',
        callback: async (response) => {
          if (settled) return;
          if (response.error || !response.access_token) {
            settled = true;
            reject(
              new Error(
                response.error_description ||
                  response.error ||
                  'Google sign-in did not return a valid session.',
              ),
            );
            return;
          }
          try {
            const credential = GoogleAuthProvider.credential(null, response.access_token);
            const result = await signInWithCredential(auth, credential);
            settled = true;
            resolve(result);
          } catch (err) {
            settled = true;
            reject(err);
          }
        },
        error_callback: (err) => {
          if (settled) return;
          settled = true;
          if (err?.type === 'popup_closed') {
            reject(new Error('popup-closed-by-user'));
          } else if (err?.type === 'popup_failed_to_open') {
            reject(new Error('popup-blocked'));
          } else {
            reject(new Error(err?.message || err?.type || 'Google sign-in failed.'));
          }
        },
      });

      client.requestAccessToken({ prompt: 'select_account' });
    };

    if (window.google?.accounts?.oauth2) {
      startTokenFlow();
      return;
    }

    loadGsiScript()
      .then(startTokenFlow)
      .catch(() => {
        signInWithPopup(auth, googleAuthProvider).then(resolve, reject);
      });
  });
}

export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
