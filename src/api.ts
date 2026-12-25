import { Platform } from 'react-native';
import type {
  EventEnrollment,
  IdentityCorrection,
} from './identityTypes';

export const DEMO_MODE = process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
export const API_BASE_URL =
  configuredUrl ||
  (process.env.NODE_ENV === 'production'
    ? 'https://REPLACE_WITH_YOUR_API_HOST'
    : Platform.OS === 'web'
      ? 'http://127.0.0.1:8787'
      : 'http://127.0.0.1:8787');

export type ApiEvent = {
  id: string;
  name: string;
  date: string | null;
  invite_code: string;
  photo_count: number;
  sorted_photo_count: number;
  pending_photo_count: number;
  failed_photo_count: number;
  face_count: number;
  people_count: number;
  group_count: number;
  last_sort_time?: string | null;
  last_sort_job?: SortJob | null;
};

export type ApiPerson = {
  id: number;
  name: string;
  first_name: string;
  last_name: string;
  email: string;
  photo_count: number;
  cluster_radius: number;
  is_enrolled: boolean;
  avatar_url: string;
};

export type ApiAlbum = {
  id: string;
  name: string;
  description: string;
  person_ids: number[];
  photo_ids: string[];
  photo_count: number;
  cover_photo_id: string | null;
  cover_url: string | null;
  top_score: number;
  photos?: ApiPhoto[];
};

export type ApiPhoto = {
  id: string;
  original_name: string;
  person_ids: number[];
  face_count: number;
  thumbnail_url: string;
  source_url?: string;
  media_asset_id?: string;
  semantic_embedding?: number[];
  raw_quality: {
    total_score?: number;
  };
  is_favorite: boolean;
  status: 'pending' | 'done' | 'failed';
  local_thumbnail?: number;
};

export type SortJob = {
  id: string;
  event_id: string;
  status: 'queued' | 'running' | 'completed' | 'cancelled' | 'error';
  progress: number;
  message: string;
  current_file: string;
  error: string;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.headers || {}),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`QuackSort API ${response.status}: ${detail || response.statusText}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export function absoluteApiUrl(path: string): string {
  return /^[a-z][a-z0-9+.-]*:/i.test(path) ? path : `${API_BASE_URL}${path}`;
}

export async function healthCheck(): Promise<boolean> {
  try {
    await request<{ status: string }>('/api/health');
    return true;
  } catch {
    return false;
  }
}

export function joinByEventCode(eventCode: string): Promise<{
  event: ApiEvent;
  manifest: { revision: string; generated_at: string; people_count: number; album_count: number };
}> {
  return request(`/api/sync/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_code: eventCode, device_name: Platform.OS }),
  });
}

export function getSyncManifest(eventId: string): Promise<{ revision: string }> {
  return request(`/api/events/${eventId}/sync`);
}

export function updatePhotoFavorites(
  eventId: string,
  photoIds: string[],
  favorite: boolean,
): Promise<{ photo_ids: string[] }> {
  return request(`/api/events/${eventId}/photos/actions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      photo_ids: photoIds,
      action: favorite ? 'favorite' : 'unfavorite',
    }),
  });
}

export function listEvents(): Promise<ApiEvent[]> {
  return request<ApiEvent[]>('/api/events');
}

export function createEvent(name: string, eventDate?: string): Promise<ApiEvent> {
  return request<ApiEvent>('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, event_date: eventDate || null }),
  });
}

export function listPeople(eventId: string): Promise<ApiPerson[]> {
  return request<ApiPerson[]>(`/api/events/${eventId}/people`);
}

export function listIdentityTemplates(eventId: string): Promise<EventEnrollment[]> {
  return request<EventEnrollment[]>(`/api/events/${eventId}/identity-templates`);
}

export function saveIdentityCorrection(
  eventId: string,
  correction: IdentityCorrection & { clientId: string },
): Promise<IdentityCorrection> {
  return request<IdentityCorrection>(`/api/events/${eventId}/identity-corrections`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cluster_id: correction.clusterId,
      enrollment_id: correction.enrollmentId,
      decision: correction.decision,
      alias: correction.alias || null,
      client_id: correction.clientId,
    }),
  });
}

export function listPersonPhotos(eventId: string, personId: string): Promise<ApiPhoto[]> {
  return request<ApiPhoto[]>(`/api/events/${eventId}/people/${personId}/photos`);
}

export function listAlbums(eventId: string): Promise<ApiAlbum[]> {
  return request<ApiAlbum[]>(`/api/events/${eventId}/albums`);
}

export function listPhotos(eventId: string): Promise<ApiPhoto[]> {
  return request<ApiPhoto[]>(`/api/events/${eventId}/photos`);
}

export function getAlbum(eventId: string, albumId: string): Promise<ApiAlbum> {
  return request<ApiAlbum>(`/api/events/${eventId}/albums/${albumId}`);
}

export function startSort(eventId: string): Promise<SortJob> {
  return request<SortJob>(`/api/events/${eventId}/sort`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refine_clusters: true }),
  });
}

export function getSortJob(jobId: string): Promise<SortJob> {
  return request<SortJob>(`/api/jobs/${jobId}`);
}

export async function uploadPhotos(
  eventId: string,
  assets: { uri: string; name: string; mimeType?: string | null }[],
): Promise<{ count: number }> {
  const body = new FormData();
  assets.forEach((asset) => {
    body.append('files', {
      uri: asset.uri,
      name: asset.name,
      type: asset.mimeType || 'image/jpeg',
    } as unknown as Blob);
  });
  return request<{ count: number }>(`/api/events/${eventId}/photos`, {
    method: 'POST',
    body,
  });
}

export function createAlbum(
  eventId: string,
  input: {
    name: string;
    description?: string;
    personIds?: number[];
    thresholds?: Record<string, number>;
  },
): Promise<ApiAlbum> {
  return request<ApiAlbum>(`/api/events/${eventId}/albums`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      description: input.description || '',
      person_ids: input.personIds || [],
      thresholds: input.thresholds || { total_score: 50 },
    }),
  });
}
