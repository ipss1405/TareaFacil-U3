import { Injectable, signal } from '@angular/core';

import {
  User as FirebaseUser,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile
} from 'firebase/auth';

import {
  getApp,
  getApps,
  initializeApp
} from 'firebase/app';

import { firebaseConfig } from '../environments/firebase.config';

export interface FirebaseRemoteUser {
  id: string;
  email: string | null;

  user_metadata?: {
    name?: string;
    full_name?: string;
  };
}

export type FirebaseAuthResult =
  | {
      success: true;
      userId: string;
    }
  | {
      success: false;
      kind: 'connectivity' | 'rejected';
      message: string;
    };

@Injectable({
  providedIn: 'root'
})
export class FirebaseAuthService {

  private readonly app =
    getApps().length > 0
      ? getApp()
      : initializeApp(firebaseConfig);

  private readonly auth =
    getAuth(this.app);

  private readonly userState =
    signal<FirebaseRemoteUser | null>(null);

  readonly currentUser =
    this.userState.asReadonly();

  constructor() {

    /*
     * Mantiene sincronizado nuestro signal
     * cuando Firebase restaura, inicia o
     * cierra una sesión.
     */
    onAuthStateChanged(
      this.auth,
      user => {
        this.userState.set(
          this.toRemoteUser(user)
        );
      }
    );

  }

  async signUp(
    email: string,
    password: string,
    name: string
  ): Promise<FirebaseAuthResult> {

    try {

      const credential =
        await createUserWithEmailAndPassword(
          this.auth,
          email,
          password
        );

      await updateProfile(
        credential.user,
        {
          displayName: name
        }
      );

      this.userState.set(
        this.toRemoteUser(
          credential.user
        )
      );

      return {
        success: true,
        userId: credential.user.uid
      };

    } catch (error) {

      return this.failure(error);

    }

  }

  async signIn(
    email: string,
    password: string
  ): Promise<FirebaseAuthResult> {

    try {

      const credential =
        await signInWithEmailAndPassword(
          this.auth,
          email,
          password
        );

      this.userState.set(
        this.toRemoteUser(
          credential.user
        )
      );

      return {
        success: true,
        userId: credential.user.uid
      };

    } catch (error) {

      return this.failure(error);

    }

  }

  async signOut(): Promise<void> {

    try {

      await firebaseSignOut(
        this.auth
      );

    } finally {

      this.userState.set(null);

    }

  }

  /*
   * Supabase usa este JWT para reconocer
   * al usuario autenticado por Firebase.
   */
  async getAccessToken():
    Promise<string | null> {

    await this.auth.authStateReady();

    const user =
      this.auth.currentUser;

    if (!user) {
      return null;
    }

    return user.getIdToken(false);

  }

  /*
   * Permite esperar explícitamente a que
   * Firebase termine de recuperar la sesión.
   */
  async waitUntilReady():
    Promise<void> {

    await this.auth.authStateReady();

    this.userState.set(
      this.toRemoteUser(
        this.auth.currentUser
      )
    );

  }

  private toRemoteUser(
    user: FirebaseUser | null
  ): FirebaseRemoteUser | null {

    if (!user) {
      return null;
    }

    return {
      id: user.uid,
      email: user.email,

      user_metadata: {
        name:
          user.displayName ?? undefined,

        full_name:
          user.displayName ?? undefined
      }
    };

  }

  private failure(
    error: unknown
  ): FirebaseAuthResult {

    const code =
      typeof error === 'object' &&
      error !== null &&
      'code' in error
        ? String(
            (error as {
              code: unknown
            }).code
          )
        : '';

    if (
      code ===
      'auth/network-request-failed'
    ) {

      return {
        success: false,
        kind: 'connectivity',
        message:
          'No se pudo conectar con Firebase. Revisa tu conexión e inténtalo de nuevo.'
      };

    }

    switch (code) {

      case 'auth/email-already-in-use':
        return {
          success: false,
          kind: 'rejected',
          message:
            'Ya existe una cuenta con este correo.'
        };

      case 'auth/invalid-email':
        return {
          success: false,
          kind: 'rejected',
          message:
            'El correo ingresado no es válido.'
        };

      case 'auth/weak-password':
        return {
          success: false,
          kind: 'rejected',
          message:
            'La contraseña no cumple los requisitos de seguridad.'
        };

      case 'auth/invalid-credential':
        return {
          success: false,
          kind: 'rejected',
          message:
            'Correo o contraseña incorrectos.'
        };

      case 'auth/too-many-requests':
        return {
          success: false,
          kind: 'rejected',
          message:
            'Se realizaron demasiados intentos. Inténtalo nuevamente más tarde.'
        };

      case 'auth/operation-not-allowed':
        return {
          success: false,
          kind: 'rejected',
          message:
            'El acceso por correo y contraseña no está habilitado en Firebase.'
        };

      default:
        return {
          success: false,
          kind: 'rejected',
          message:
            'No se pudo completar la autenticación con Firebase.'
        };

    }

  }

}