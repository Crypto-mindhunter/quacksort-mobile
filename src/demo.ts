import { colors } from './theme';
import type { ApiAlbum, ApiEvent, ApiPhoto } from './api';
import type { Person } from './data';

const photoAssets = [
  require('../assets/event-photo-1.webp'),
  require('../assets/event-photo-2.webp'),
  require('../assets/event-photo-3.webp'),
];

export const demoEvent: ApiEvent = {
  id: 'demo-event',
  name: 'QuackSort preview event',
  date: 'Demo library',
  invite_code: 'DEMO',
  photo_count: 3,
  sorted_photo_count: 3,
  pending_photo_count: 0,
  failed_photo_count: 0,
  face_count: 7,
  people_count: 3,
  group_count: 2,
  last_sort_time: '2026-12-24T09:00:00.000Z',
  last_sort_job: {
    id: 'demo-sort',
    event_id: 'demo-event',
    status: 'completed',
    progress: 100,
    message: 'Demo library ready',
    current_file: '',
    error: '',
  },
};

export const demoPeople: Person[] = [
  {
    id: 'demo-1',
    name: 'Quack 1',
    initials: 'Q1',
    photos: 2,
    confidence: 98,
    color: colors.teal,
    avatarUrl: undefined,
  },
  {
    id: 'demo-2',
    name: 'Quack 2',
    initials: 'Q2',
    photos: 2,
    confidence: 94,
    color: '#B45E7B',
    avatarUrl: undefined,
  },
  {
    id: 'demo-3',
    name: 'Quack 3',
    initials: 'Q3',
    photos: 1,
    confidence: 91,
    color: '#6375A8',
    avatarUrl: undefined,
  },
];

export const demoPhotos: ApiPhoto[] = photoAssets.map((asset, index) => ({
  id: `demo-photo-${index + 1}`,
  original_name: `Demo moment ${index + 1}.webp`,
  person_ids: index === 2 ? [1, 2] : [index],
  face_count: index + 1,
  thumbnail_url: `demo://photo-${index + 1}`,
  raw_quality: { total_score: [0.92, 0.87, 0.82][index] },
  is_favorite: index === 0,
  status: 'done',
  local_thumbnail: asset,
}));

export const demoAlbums: ApiAlbum[] = [
  {
    id: 'demo-album',
    name: 'Best moments',
    description: 'Bundled QuackSort preview photos',
    person_ids: [0, 1, 2],
    photo_ids: demoPhotos.map((photo) => photo.id),
    photo_count: demoPhotos.length,
    cover_photo_id: demoPhotos[0].id,
    cover_url: demoPhotos[0].thumbnail_url,
    top_score: demoPhotos[0].raw_quality.total_score || 0,
    photos: demoPhotos,
  },
];
