import { AfterViewInit, Component, ElementRef, inject, InjectionToken, Input, NgZone, OnChanges, OnDestroy, signal, ViewChild } from '@angular/core';
import * as L from 'leaflet';

export const TASK_MAP_LEAFLET = new InjectionToken<typeof L>('Task map Leaflet', { factory: () => L });

@Component({
  selector: 'app-task-location-map',
  template: `
    <section class="map-card" aria-label="Ubicación de la tarea">
      <h4>Ubicación de la tarea</h4>
      <div #container class="task-map" role="region" aria-label="Mapa interactivo de la ubicación registrada"></div>
      @if (message()) { <p role="status">{{ message() }}</p> }
      <small>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors</small>
    </section>
  `,
  styles: `
    :host { display: block; min-width: 0; margin-top: 10px; }
    .map-card { padding: 10px; border: 1px solid #eae7f6; border-radius: 17px; background: #f6f4ff; box-shadow: 3px 4px 10px rgba(57,48,111,.06); }
    h4 { margin: 0 0 8px; color: #2d2a45; font-size: 14px; }
    .task-map { width: 100%; height: 220px; min-width: 0; border-radius: 12px; background: #eef1fb; isolation: isolate; }
    p, small { color: #6b6690; font-size: 12px; line-height: 1.5; }
    p { margin: 8px 0; }
    small { display: block; margin-top: 6px; }
    a { color: #5947b8; }
    a:focus-visible { outline: 2px solid #6d5ae6; outline-offset: 2px; }
  `
})
export class TaskLocationMapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() latitude?: number;
  @Input() longitude?: number;
  @ViewChild('container', { static: true }) container!: ElementRef<HTMLElement>;
  readonly message = signal('');
  private readonly leaflet = inject(TASK_MAP_LEAFLET);
  private readonly zone = inject(NgZone);
  private map?: L.Map;
  private marker?: L.Marker;
  private tiles?: L.TileLayer;
  private observer?: ResizeObserver;
  private viewReady = false;

  ngAfterViewInit(): void { this.viewReady = true; this.renderMap(); }
  ngOnChanges(): void { if (this.viewReady) this.renderMap(); }

  private renderMap(): void {
    const lat = this.latitude;
    const lng = this.longitude;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      this.dispose();
      return;
    }
    try {
      if (!this.map) {
        this.map = this.leaflet.map(this.container.nativeElement, { center: [lat, lng], zoom: 15, maxZoom: 19 });
        this.tiles = this.leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        });
        this.tiles.on('tileerror', this.tileError);
        this.tiles.on('load', this.tilesLoaded);
        this.tiles.addTo(this.map);
        this.marker = this.leaflet.marker([lat, lng], {
          title: 'Ubicación registrada', alt: 'Punto de ubicación de la tarea',
          icon: this.leaflet.divIcon({ className: 'task-location-pin', iconSize: [24, 24], iconAnchor: [12, 12],
            html: '<span style="display:block;width:20px;height:20px;border:3px solid white;border-radius:50%;background:#6d5ae6;box-shadow:0 2px 8px #2d2a4566;box-sizing:border-box"></span>' })
        }).addTo(this.map);
        if (typeof ResizeObserver !== 'undefined') {
          this.observer = new ResizeObserver(() => {
            try { this.map?.invalidateSize({ pan: false }); } catch { this.unavailable(); }
          });
          this.observer.observe(this.container.nativeElement);
        }
      } else {
        this.marker?.setLatLng([lat, lng]);
        this.map.setView([lat, lng], this.map.getZoom(), { animate: false });
      }
      this.map.invalidateSize({ pan: false });
    } catch {
      this.dispose();
      this.unavailable();
    }
  }

  private readonly tileError = () => this.unavailable();
  private readonly tilesLoaded = () => {
    // A completed batch can contain failed tiles; clear the notice only when all visible tiles loaded.
    const images = this.container.nativeElement.querySelectorAll<HTMLImageElement>('.leaflet-tile');
    if (images.length && Array.from(images).every(image => image.complete && image.naturalWidth > 0)) {
      this.zone.run(() => this.message.set(''));
    }
  };
  private unavailable(): void {
    this.zone.run(() => this.message.set('Mapa no disponible. Puedes continuar guardando la tarea con sus coordenadas.'));
  }
  private dispose(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.tiles?.off('tileerror', this.tileError);
    this.tiles?.off('load', this.tilesLoaded);
    try { this.map?.remove(); } catch { /* A visual cleanup failure must not affect the form. */ }
    this.map = undefined;
    this.marker = undefined;
    this.tiles = undefined;
  }
  ngOnDestroy(): void { this.viewReady = false; this.dispose(); }
}
