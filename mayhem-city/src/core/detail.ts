/**
 * Detail levels: what the game may spend on looks. Every feature that can get expensive
 * (shadows, debris, physics bodies, particles, view distance) reads its budget from here.
 */
export const DETAIL_LEVELS = ['low', 'medium', 'high', 'ultra'] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export interface DetailSettings {
  /** Upper limit for the render resolution relative to CSS pixels (below 1 renders smaller). */
  maxPixelRatio: number;
  /** Edge smoothing; only takes effect after a reload. */
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Metres; fog ends and the camera stops drawing here. */
  viewDistance: number;
  /** Metres from the camera; people further away are drawn as a few boxes. */
  peopleDetailDistance: number;
  /** Most loose debris pieces alive at once. */
  maxDebris: number;
  /** Most physics bodies awake at once; the rest are frozen. */
  maxActiveBodies: number;
  /** Most particles (dust, smoke, sparks) alive at once. */
  maxParticles: number;
}

export const DETAIL: Record<DetailLevel, DetailSettings> = {
  low: { maxPixelRatio: 0.75, antialias: false, shadows: false, shadowMapSize: 512, viewDistance: 250, peopleDetailDistance: 20, maxDebris: 300, maxActiveBodies: 150, maxParticles: 1000 },
  medium: { maxPixelRatio: 1, antialias: true, shadows: true, shadowMapSize: 1024, viewDistance: 400, peopleDetailDistance: 40, maxDebris: 800, maxActiveBodies: 400, maxParticles: 3000 },
  high: { maxPixelRatio: 1.5, antialias: true, shadows: true, shadowMapSize: 2048, viewDistance: 600, peopleDetailDistance: 65, maxDebris: 2000, maxActiveBodies: 1000, maxParticles: 8000 },
  ultra: { maxPixelRatio: 2, antialias: true, shadows: true, shadowMapSize: 4096, viewDistance: 900, peopleDetailDistance: 110, maxDebris: 5000, maxActiveBodies: 2500, maxParticles: 20000 },
};

export const DEFAULT_DETAIL: DetailLevel = 'medium';

export function isDetailLevel(v: unknown): v is DetailLevel {
  return typeof v === 'string' && (DETAIL_LEVELS as readonly string[]).includes(v);
}

const STORAGE_KEY = 'mayhem-city.detail';

export function loadDetailLevel(): DetailLevel {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isDetailLevel(v) ? v : DEFAULT_DETAIL;
  } catch {
    return DEFAULT_DETAIL;
  }
}

export function saveDetailLevel(level: DetailLevel): void {
  try {
    localStorage.setItem(STORAGE_KEY, level);
  } catch {
    /* private mode: just don't remember it */
  }
}
