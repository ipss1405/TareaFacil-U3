import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { environment } from '../environments/environment';
import { FirebaseAuthService } from './firebase-auth.service';
import { SupabaseClientService } from './supabase-client.service';

describe('SupabaseClientService with Firebase Third-Party Auth', () => {
  const getAccessToken = vi.fn();

  beforeEach(() => {
    getAccessToken.mockReset().mockResolvedValue('firebase-test-token');
    TestBed.configureTestingModule({ providers: [
      { provide: FirebaseAuthService, useValue: { getAccessToken } }
    ] });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is lazy and shares one client without reading remote credentials', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const service = TestBed.inject(SupabaseClientService);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAccessToken).not.toHaveBeenCalled();
    const client = service.client;
    expect(service.client).toBe(client);
    // The SDK asks Firebase for the Realtime token when creating the client.
    expect(getAccessToken).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the configured public key and current Firebase JWT for database requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('[]', {
      status: 200, headers: { 'Content-Type': 'application/json' }
    }));
    vi.stubGlobal('fetch', fetchMock);
    await TestBed.inject(SupabaseClientService).client.from('tasks_u3').select('*');
    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(url).origin).toBe(new URL(environment.supabase.url).origin);
    expect(new URL(url).pathname).toBe('/rest/v1/tasks_u3');
    expect(new Headers(options.headers).get('apikey')).toBe(environment.supabase.publishableKey);
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer firebase-test-token');
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps one client without retaining the previous Firebase token after logout', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('[]', {
      status: 200, headers: { 'Content-Type': 'application/json' }
    }));
    vi.stubGlobal('fetch', fetchMock);
    const service = TestBed.inject(SupabaseClientService);
    const client = service.client;
    await client.from('tasks_u3').select('*');
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).toBe('Bearer firebase-test-token');
    getAccessToken.mockResolvedValue(null);
    await client.from('tasks_u3').select('*');
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('authorization')).toBe(`Bearer ${environment.supabase.publishableKey}`);
    getAccessToken.mockResolvedValue('firebase-next-user-token');
    await client.from('tasks_u3').select('*');
    expect(new Headers(fetchMock.mock.calls[2][1].headers).get('authorization')).toBe('Bearer firebase-next-user-token');
    expect(service.client).toBe(client);
  });

  it('rejects a secret key before creating a client or sending requests', () => {
    const original = environment.supabase.publishableKey;
    try {
      environment.supabase.publishableKey = 'sb_secret_not_allowed';
      expect(() => TestBed.inject(SupabaseClientService).client).toThrow('Publishable Key');
    } finally {
      environment.supabase.publishableKey = original;
    }
  });
});
