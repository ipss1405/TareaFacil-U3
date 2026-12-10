import { Injectable, inject } from '@angular/core';
import {
  createClient,
  SupabaseClient
} from '@supabase/supabase-js';

import { environment } from '../environments/environment';
import { FirebaseAuthService } from './firebase-auth.service';

@Injectable({
  providedIn: 'root'
})
export class SupabaseClientService {

  private readonly firebaseAuth =
    inject(FirebaseAuthService);

  private instance?: SupabaseClient;

  /*
   * Cliente Supabase utilizado para:
   *
   * - PostgreSQL
   * - Realtime
   * - futuras funciones de Storage
   *
   * La autenticación ya no depende de Supabase Auth.
   * Firebase entrega el JWT mediante accessToken.
   */
  get client(): SupabaseClient {

    if (!this.instance) {

      const {
        url,
        publishableKey
      } = environment.supabase;

      if (
        !url ||
        !publishableKey
      ) {
        throw new Error(
          'Configura Project URL y Publishable Key de Supabase.'
        );
      }

      if (
        !publishableKey.startsWith(
          'sb_publishable_'
        )
      ) {
        throw new Error(
          'Usa exclusivamente la Publishable Key pública de Supabase.'
        );
      }

      const parsed =
        new URL(url);

      if (
        parsed.protocol !== 'https:' ||
        parsed.username ||
        parsed.password
      ) {
        throw new Error(
          'Project URL debe ser una URL HTTPS pública de Supabase.'
        );
      }

      this.instance =
        createClient(
          url,
          publishableKey,
          {

            /*
             * Firebase Authentication entrega
             * el JWT actual del usuario.
             *
             * Supabase verifica este token mediante
             * la integración Third-Party Auth.
             */
            accessToken: async () => {
              return (
                await this.firebaseAuth
                  .getAccessToken()
              );
            },

            /*
             * Controlamos los tiempos de espera
             * de las solicitudes HTTP.
             */
            global: {

              fetch: (
                input,
                init
              ) => {

                const timeoutSignal =
                  AbortSignal.timeout(8000);

                const signal =
                  init?.signal
                    ? AbortSignal.any([
                        init.signal,
                        timeoutSignal
                      ])
                    : timeoutSignal;

                return fetch(
                  input,
                  {
                    ...init,
                    signal
                  }
                );

              }

            }

          }
        );

    }

    return this.instance;

  }

}