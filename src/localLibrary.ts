import { Directory, File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { Platform } from 'react-native';
import type { ApiAlbum, ApiPhoto } from './api';
import type { Person } from './data';
import { emptyLocalSortState, type LocalSortState } from './sortTypes';

const LIBRARY_KEY = 'quacksort.local-library.v1';
const libraryDirectory = Platform.OS === 'web' ? null : new Directory(Paths.document, 'quacksort-gallery');
const manifestFile = libraryDirectory ? new File(libraryDirectory, 'library.json') : null;
let nativeSaveQueue: Promise<void> = Promise.resolve();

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

async function readNativeState(): Promise<LocalLibraryState> {
  if (!manifestFile?.exists) return { photos: [], favoritePhotoIds: [], albums: [], people: [], sortState: emptyLocalSortState(), profile: defaultProfile() };
  const state = JSON.parse(await manifestFile.text()) as Partial<LocalLibraryState>;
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
  const write = async () => {
    if (manifestFile) await manifestFile.write(serialized);
  };
  nativeSaveQueue = nativeSaveQueue.then(write, write);
  await nativeSaveQueue;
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
  let previewUri = uri;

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
    const preview = await ImageManipulator.manipulateAsync(
      storedUri,
      [{ resize: { width: 420 } }],
      { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG },
    );
    const previewTarget = new File(libraryDirectory, `${id}-preview.jpg`);
    await new File(preview.uri).copy(previewTarget, { overwrite: true });
    previewUri = previewTarget.uri;
  }

  return {
    id,
    original_name: safeName,
    person_ids: [],
    face_count: 0,
    thumbnail_url: previewUri,
    source_url: storedUri,
    raw_quality: {},
    is_favorite: false,
    status: 'pending',
  };
}

export async function removeStoredPhoto(photo: ApiPhoto): Promise<void> {
  if (Platform.OS === 'web' || !photo.id.startsWith('device-')) return;
  const file = new File(photo.source_url || photo.thumbnail_url);
  if (file.exists) file.delete();
  const preview = new File(photo.thumbnail_url);
  if (preview.uri !== file.uri && preview.exists) preview.delete();
  const thumbnailDirectory = new Directory(Paths.document, 'quacksort-gallery', 'face-thumbnails');
  if (thumbnailDirectory.exists) {
    for (const entry of thumbnailDirectory.list()) {
      if (entry instanceof File && entry.name.startsWith(`${photo.id}-`)) entry.delete();
    }
  }
}

export type LocalStorageUsage = {
  photosBytes: number;
  faceThumbnailsBytes: number;
  modelBytes: number;
  temporaryBytes: number;
};

function directoryBytes(directory: Directory | null): number {
  if (!directory?.exists) return 0;
  let total = 0;
  for (const entry of directory.list()) {
    total += entry instanceof Directory ? directoryBytes(entry) : entry.size;
  }
  return total;
}

export function getLocalStorageUsage(): LocalStorageUsage {
  if (Platform.OS === 'web') {
    const size = globalThis.localStorage?.getItem(LIBRARY_KEY)?.length || 0;
    return { photosBytes: size, faceThumbnailsBytes: 0, modelBytes: 0, temporaryBytes: 0 };
  }
  const faceThumbnailsBytes = directoryBytes(
    new Directory(Paths.document, 'quacksort-gallery', 'face-thumbnails'),
  );
  return {
    photosBytes: Math.max(0, directoryBytes(libraryDirectory) - faceThumbnailsBytes),
    faceThumbnailsBytes,
    modelBytes: directoryBytes(new Directory(Paths.document, 'quacksort-models')),
    temporaryBytes:
      directoryBytes(new Directory(Paths.cache, 'quacksort-model-extract')) +
      (new File(Paths.cache, 'quacksort-buffalo_l.zip').exists
        ? new File(Paths.cache, 'quacksort-buffalo_l.zip').size
        : 0),
  };
}

export function clearTemporaryFiles(): void {
  if (Platform.OS === 'web') return;
  const extraction = new Directory(Paths.cache, 'quacksort-model-extract');
  const archive = new File(Paths.cache, 'quacksort-buffalo_l.zip');
  if (extraction.exists) extraction.delete();
  if (archive.exists) archive.delete();
}

export function clearAllLocalPhotos(): void {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(LIBRARY_KEY);
    return;
  }
  if (libraryDirectory?.exists) libraryDirectory.delete();
}

export async function storeAvatarPhoto(uri: string, targetName: string): Promise<string> {
  if (Platform.OS === 'web') return uri;
  libraryDirectory?.create({ idempotent: true, intermediates: true });
  const target = new File(libraryDirectory!, `${targetName}.jpg`);
  await new File(uri).copy(target, { overwrite: true });
  return target.uri;
}
