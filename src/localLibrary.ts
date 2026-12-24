import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { ApiAlbum, ApiPhoto } from './api';
import type { Person } from './data';
import { emptyLocalSortState, type LocalSortState } from './sortTypes';

const LIBRARY_KEY = 'quacksort.local-library.v1';
const libraryDirectory = Platform.OS === 'web' ? null : new Directory(Paths.document, 'quacksort-gallery');
const manifestFile = libraryDirectory ? new File(libraryDirectory, 'library.json') : null;

type LocalLibraryState = {
  photos: ApiPhoto[];
  favoritePhotoIds: string[];
  albums: ApiAlbum[];
  people: Person[];
  sortState: LocalSortState;
  profile: { name: string; avatarUri?: string };
};

function defaultProfile() {
  return { name: 'My gallery' };
}

function readNativeState(): LocalLibraryState {
  if (!manifestFile?.exists) return { photos: [], favoritePhotoIds: [], albums: [], people: [], sortState: emptyLocalSortState(), profile: defaultProfile() };
  const state = JSON.parse(manifestFile.textSync()) as Partial<LocalLibraryState>;
  return {
    photos: state.photos || [],
    favoritePhotoIds: state.favoritePhotoIds || [],
    albums: state.albums || [],
    people: state.people || [],
    sortState: state.sortState || emptyLocalSortState(),
    profile: state.profile || defaultProfile(),
  };
}

export async function loadLocalLibrary(): Promise<LocalLibraryState> {
  if (Platform.OS === 'web') {
    const saved = globalThis.localStorage?.getItem(LIBRARY_KEY);
    if (!saved) return { photos: [], favoritePhotoIds: [], albums: [], people: [], sortState: emptyLocalSortState(), profile: defaultProfile() };
    const state = JSON.parse(saved) as Partial<LocalLibraryState>;
    return {
      photos: state.photos || [],
      favoritePhotoIds: state.favoritePhotoIds || [],
      albums: state.albums || [],
      people: state.people || [],
      sortState: state.sortState || emptyLocalSortState(),
      profile: state.profile || defaultProfile(),
    };
  }
  return readNativeState();
}

export async function saveLocalLibrary(state: LocalLibraryState): Promise<void> {
  const serialized = JSON.stringify(state);
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(LIBRARY_KEY, serialized);
    return;
  }
  libraryDirectory?.create({ idempotent: true, intermediates: true });
  await manifestFile?.write(serialized);
}

export async function storePickerPhoto(
  uri: string,
  fileName: string | null | undefined,
  index: number,
  sourceId = uri,
): Promise<ApiPhoto> {
  const stableHash = Array.from(sourceId).reduce(
    (hash, character) => ((hash << 5) - hash + character.charCodeAt(0)) | 0,
    0,
  );
  const id = `device-${Math.abs(stableHash).toString(36)}`;
  const safeName = fileName?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'photo.jpg';
  let storedUri = uri;

  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`Could not copy selected photo (${response.status})`);
    const blob = await response.blob();
    storedUri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error || new Error('Could not read selected photo'));
      reader.readAsDataURL(blob);
    });
  } else if (libraryDirectory) {
    libraryDirectory.create({ idempotent: true, intermediates: true });
    const extension = safeName.includes('.') ? safeName.slice(safeName.lastIndexOf('.')) : '.jpg';
    const target = new File(libraryDirectory, `${id}${extension}`);
    const source = new File(uri);
    await source.copy(target, { overwrite: true });
    storedUri = target.uri;
  }

  return {
    id,
    original_name: safeName,
    person_ids: [],
    face_count: 0,
    thumbnail_url: storedUri,
    raw_quality: {},
    is_favorite: false,
    status: 'pending',
  };
}

export async function removeStoredPhoto(photo: ApiPhoto): Promise<void> {
  if (Platform.OS === 'web' || !photo.id.startsWith('device-')) return;
  const file = new File(photo.thumbnail_url);
  if (file.exists) file.delete();
  const thumbnailDirectory = new Directory(Paths.document, 'quacksort-gallery', 'face-thumbnails');
  if (thumbnailDirectory.exists) {
    for (const entry of thumbnailDirectory.list()) {
      if (entry instanceof File && entry.name.startsWith(`${photo.id}-`)) entry.delete();
    }
  }
}

export async function storeAvatarPhoto(uri: string, targetName: string): Promise<string> {
  if (Platform.OS === 'web') return uri;
  libraryDirectory?.create({ idempotent: true, intermediates: true });
  const target = new File(libraryDirectory!, `${targetName}.jpg`);
  await new File(uri).copy(target, { overwrite: true });
  return target.uri;
}
