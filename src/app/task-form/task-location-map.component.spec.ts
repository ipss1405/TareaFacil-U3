import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { TASK_MAP_LEAFLET, TaskLocationMapComponent } from './task-location-map.component';

describe('TaskLocationMapComponent visual lifecycle', () => {
  const map = { remove: vi.fn(), invalidateSize: vi.fn(), setView: vi.fn(), getZoom: vi.fn(() => 15) };
  const marker = { addTo: vi.fn(), setLatLng: vi.fn() };
  const tiles = { addTo: vi.fn(), on: vi.fn(), off: vi.fn() };
  const leaflet = { map: vi.fn(), marker: vi.fn(), divIcon: vi.fn(), tileLayer: vi.fn() };
  const events = new Map<string, () => void>();

  beforeEach(() => {
    vi.resetAllMocks(); events.clear();
    leaflet.map.mockReturnValue(map); leaflet.marker.mockReturnValue(marker);
    leaflet.tileLayer.mockReturnValue(tiles); map.getZoom.mockReturnValue(15);
    marker.addTo.mockReturnValue(marker); tiles.addTo.mockReturnValue(tiles);
    tiles.on.mockImplementation((name, callback) => { events.set(name, callback); return tiles; });
    TestBed.configureTestingModule({ imports: [TaskLocationMapComponent], providers: [
      { provide: TASK_MAP_LEAFLET, useValue: leaflet }
    ] });
  });
  afterEach(() => vi.unstubAllGlobals());

  function create(latitude?: number, longitude?: number) {
    const fixture = TestBed.createComponent(TaskLocationMapComponent);
    fixture.componentRef.setInput('latitude', latitude);
    fixture.componentRef.setInput('longitude', longitude);
    fixture.detectChanges();
    return fixture;
  }

  it('does not initialize Leaflet without valid coordinates', () => {
    const fixture = create();
    for (const [latitude, longitude] of [[NaN, 0], [91, 0], [0, Infinity], [0, -181]]) {
      fixture.componentRef.setInput('latitude', latitude);
      fixture.componentRef.setInput('longitude', longitude);
      fixture.detectChanges();
    }
    expect(leaflet.map).not.toHaveBeenCalled();
  });

  it('centers on exact coordinates with a visible point and OSM attribution', () => {
    const latitude = -33.456789123; const longitude = -70.654321987;
    const fixture = create(latitude, longitude);
    expect(leaflet.map).toHaveBeenCalledExactlyOnceWith(expect.any(HTMLElement), expect.objectContaining({ center: [latitude, longitude], zoom: 15 }));
    expect(leaflet.marker).toHaveBeenCalledWith([latitude, longitude], expect.any(Object));
    expect(leaflet.tileLayer).toHaveBeenCalledWith('https://tile.openstreetmap.org/{z}/{x}/{y}.png', expect.objectContaining({ attribution: expect.stringContaining('OpenStreetMap') }));
    expect(fixture.componentInstance.latitude).toBe(latitude);
    expect(fixture.componentInstance.longitude).toBe(longitude);
    expect((fixture.nativeElement as HTMLElement).querySelector('a')?.href).toBe('https://www.openstreetmap.org/copyright');
  });

  it('moves the existing point without duplicating the map and supports zero coordinates', () => {
    const fixture = create(-33, -70);
    fixture.componentRef.setInput('latitude', 0); fixture.componentRef.setInput('longitude', 0);
    fixture.detectChanges();
    expect(leaflet.map).toHaveBeenCalledOnce(); expect(leaflet.marker).toHaveBeenCalledOnce();
    expect(marker.setLatLng).toHaveBeenCalledWith([0, 0]);
    expect(map.setView).toHaveBeenCalledWith([0, 0], 15, { animate: false });
  });

  it('removes listeners and the map on destroy so re-entry gets a fresh instance', () => {
    const fixture = create(-33, -70); fixture.destroy();
    expect(tiles.off).toHaveBeenCalledWith('tileerror', expect.any(Function));
    expect(map.remove).toHaveBeenCalledOnce();
    create(-33, -70); expect(leaflet.map).toHaveBeenCalledTimes(2);
  });

  it('invalidates size after Ionic layout changes and disconnects its observer', () => {
    let resized!: () => void;
    const disconnect = vi.fn(); const observe = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resized = callback; }
      observe = observe; disconnect = disconnect;
    });
    const fixture = create(-33, -70); map.invalidateSize.mockClear(); resized();
    expect(map.invalidateSize).toHaveBeenCalledWith({ pan: false });
    fixture.destroy(); expect(disconnect).toHaveBeenCalledOnce();
  });

  it('keeps a visible notice and attribution if tiles fail, without changing coordinates', () => {
    const fixture = create(-33, -70); events.get('tileerror')!(); fixture.detectChanges();
    expect(fixture.componentInstance.message()).toContain('Puedes continuar guardando');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('OpenStreetMap');
    expect(fixture.componentInstance.latitude).toBe(-33);
    expect(fixture.componentInstance.longitude).toBe(-70);
  });

  it('contains a Leaflet initialization failure and releases a partially created map', () => {
    leaflet.tileLayer.mockImplementation(() => { throw new Error('Visual failure'); });
    const fixture = create(-33, -70);
    expect(map.remove).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.message()).toContain('Mapa no disponible');
  });
});
