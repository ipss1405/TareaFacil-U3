import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked
} from '@angular/core';

import {
  RealtimeChannel,
  RealtimePostgresChangesPayload
} from '@supabase/supabase-js';

import { AuthService } from './auth.service';
import { FirebaseAuthService } from './firebase-auth.service';
import { SupabaseClientService } from './supabase-client.service';
import { TaskService } from './task.service';

import {
  fromRemote,
  readRemoteTask,
  RemoteTask,
  sameTaskContent
} from './remote-task.model';

type ConnectionState =
  | 'connected'
  | 'disconnected'
  | 'reconnecting';

interface Connection {
  local: object;
  remote: object;
  status: ConnectionState;
  message?: string;
}

@Injectable({
  providedIn: 'root'
})
export class TaskRealtimeService {

  private readonly auth =
    inject(AuthService);

  /*
   * EVA 3:
   * La identidad remota ahora viene
   * desde Firebase Authentication.
   */
  private readonly remoteAuth =
    inject(FirebaseAuthService);

  private readonly clients =
    inject(SupabaseClientService);

  private readonly tasks =
    inject(TaskService);

  /*
   * EVA 2 -> tasks
   * EVA 3 -> tasks_u3
   */
  private readonly tableName =
    'tasks_u3';

  private readonly connection =
    signal<Connection | null>(null);

  private generation = 0;

  // ==========================================================
  // ESTADO DE CONEXIÓN REALTIME
  // ==========================================================

  readonly state =
    computed(() => {

      const local =
        this.auth.currentUser();

      const remote =
        this.remoteAuth.currentUser();

      const connection =
        this.connection();

      return (
        local?.remoteUserId &&
        local.remoteUserId === remote?.id &&
        connection?.local === local &&
        connection.remote === remote
      )
        ? connection
        : {
            status:
              'disconnected' as ConnectionState,

            message:
              undefined
          };

    });

  readonly label =
    computed(
      () =>
        ({
          connected:
            'En tiempo real',

          disconnected:
            'Desconectado',

          reconnecting:
            'Reconectando'
        })[this.state().status]
    );

  constructor() {

    effect(onCleanup => {

      const ready =
        this.auth.isReady();

      const local =
        this.auth.currentUser();

      const remote =
        this.remoteAuth.currentUser();

      const generation =
        ++this.generation;

      /*
       * Realtime solo inicia cuando:
       *
       * 1. AuthService terminó de iniciar.
       * 2. Existe usuario local.
       * 3. Existe usuario Firebase.
       * 4. Ambos corresponden al mismo UID.
       */
      if (
        !ready ||
        !local?.remoteUserId ||
        local.remoteUserId !== remote?.id
      ) {
        return;
      }

      untracked(() => {

        let active =
          true;

        let channel:
          RealtimeChannel |
          undefined;

        let remove =
          () => {
            active = false;
          };

        /*
         * Esta cola mantiene ordenados
         * los eventos INSERT y UPDATE.
         */
        let queue =
          Promise.resolve();

        // ------------------------------------------------------
        // COMPROBAR SESIÓN ACTUAL
        // ------------------------------------------------------

        const current =
          () =>
            active &&
            generation ===
              this.generation &&
            this.auth.currentUser() ===
              local &&
            this.remoteAuth.currentUser() ===
              remote &&
            local.remoteUserId ===
              remote.id;

        const assertCurrent =
          () => {

            if (!current()) {

              throw new Error(
                'La sesión Realtime cambió.'
              );

            }

          };

        // ------------------------------------------------------
        // PUBLICAR ESTADO
        // ------------------------------------------------------

        const publish =
          (
            status:
              ConnectionState,

            message?:
              string
          ) => {

            if (current()) {

              this.connection.set({
                local,
                remote,
                status,
                message
              });

            }

          };

        // ------------------------------------------------------
        // RECIBIR CAMBIOS REMOTOS
        // ------------------------------------------------------

        const receive =
          (
            payload:
              RealtimePostgresChangesPayload<RemoteTask>
          ) => {

            /*
             * Solo aceptamos:
             *
             * - INSERT
             * - UPDATE
             * - schema public
             * - tabla tasks_u3
             * - mismo Firebase UID
             */
            if (
              !current() ||

              ![
                'INSERT',
                'UPDATE'
              ].includes(
                payload.eventType
              ) ||

              payload.schema !==
                'public' ||

              payload.table !==
                this.tableName ||

              !payload.new ||

              typeof payload.new !==
                'object' ||

              (
                payload.new as
                  Partial<RemoteTask>
              ).owner_id !==
                remote.id
            ) {

              return;

            }

            /*
             * Aplicamos los eventos
             * uno después del otro.
             */
            queue =
              queue
                .then(
                  async () => {

                    assertCurrent();

                    await this.tasks.ready;

                    assertCurrent();

                    const row =
                      readRemoteTask(
                        payload.new,
                        remote.id
                      );

                    const existing =
                      this.tasks
                        .syncTasks(
                          local.id
                        )
                        .find(
                          task =>
                            task.remoteId ===
                            row.id
                        );

                    /*
                     * Si ya tenemos una
                     * revisión igual o más
                     * reciente, ignoramos
                     * el evento.
                     */
                    if (
                      existing
                        ?.remoteRevision !==
                        undefined &&
                      row.revision <=
                        existing.remoteRevision
                    ) {

                      return;

                    }

                    /*
                     * Si tenemos cambios
                     * offline pendientes,
                     * no los sobrescribimos.
                     */
                    if (
                      existing?.syncStatus ===
                        'pending' &&
                      !sameTaskContent(
                        existing,
                        row
                      )
                    ) {

                      this.connection.update(
                        value =>
                          value
                            ? {
                                ...value,

                                message:
                                  'Hay cambios locales pendientes. Pulsa Sincronizar para combinar los cambios remotos.'
                              }
                            : value
                      );

                      return;

                    }

                    await this.tasks
                      .acceptRemote(

                        fromRemote(
                          row,
                          local.id
                        ),

                        assertCurrent,

                        existing
                          ?.syncStatus ===
                          'pending'
                          ? {
                              ...existing
                            }
                          : undefined,

                        true
                      );

                    assertCurrent();

                    /*
                     * Limpiamos el aviso
                     * cuando ya no quedan
                     * cambios pendientes.
                     */
                    if (
                      !this.tasks
                        .pendingSyncCount()
                    ) {

                      this.connection.update(
                        value =>
                          value
                            ? {
                                ...value,
                                message:
                                  undefined
                              }
                            : value
                      );

                    }

                  }
                )
                .catch(
                  () => {

                    if (current()) {

                      this.connection.update(
                        value =>
                          value
                            ? {
                                ...value,

                                message:
                                  'No se pudo aplicar un cambio remoto. Tus datos locales se conservan; utiliza Sincronizar.'
                              }
                            : value
                      );

                    }

                  }
                );

          };

        // ------------------------------------------------------
        // CONECTAR REALTIME
        // ------------------------------------------------------

        publish(
          'reconnecting'
        );

        try {

          const client =
            this.clients.client;

          /*
           * Cerramos correctamente el
           * canal cuando cambia la sesión
           * o se destruye el efecto.
           */
          remove =
            () => {

              active =
                false;

              if (channel) {

                const previous =
                  channel;

                channel =
                  undefined;

                void client
                  .removeChannel(
                    previous
                  )
                  .catch(
                    () =>
                      undefined
                  );

              }

            };

          onCleanup(
            remove
          );

          /*
           * Canal exclusivo para:
           *
           * tabla tasks_u3
           * +
           * UID Firebase actual
           */
          channel =
            client.channel(
              `tasks_u3:${remote.id}:${generation}`
            );

          channel

            .on<RemoteTask>(
              'postgres_changes',

              {
                event:
                  'INSERT',

                schema:
                  'public',

                table:
                  this.tableName,

                filter:
                  `owner_id=eq.${remote.id}`
              },

              receive
            )

            .on<RemoteTask>(
              'postgres_changes',

              {
                event:
                  'UPDATE',

                schema:
                  'public',

                table:
                  this.tableName,

                filter:
                  `owner_id=eq.${remote.id}`
              },

              receive
            )

            .subscribe(
              (
                status,
                error
              ) => {

                if (
                  status ===
                  'SUBSCRIBED'
                ) {

                  publish(
                    'connected'
                  );

                } else if (
                  status ===
                  'CLOSED'
                ) {

                  publish(
                    'disconnected'
                  );

                } else {

                  publish(
                    'reconnecting',

                    error?.message ??
                      'Realtime no está disponible. Puedes seguir usando Sincronizar.'
                  );

                }

              }
            );

        } catch {

          remove();

          this.connection.set({

            local,
            remote,

            status:
              'disconnected',

            message:
              'Realtime no está disponible. Puedes seguir usando Sincronizar.'

          });

        }

      });

    });

  }

}