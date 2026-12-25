import type {
  IdentityCorrection,
  IdentityMatch,
  IdentitySuggestion,
} from './identityTypes';

export type StoredFace = {
  embedding: number[];
  cluster: number;
  thumbnailUri?: string;
  score?: number;
  area?: number;
};

export type LocalSortState = {
  modelVersion: string | null;
  facesByPhoto: Record<string, StoredFace[]>;
  centroids: Record<string, number[]>;
  nextClusterId: number;
  identityMatches?: Record<string, IdentityMatch>;
  identitySuggestions?: IdentitySuggestion[];
  identityCorrections?: IdentityCorrection[];
};

export const emptyLocalSortState = (): LocalSortState => ({
  modelVersion: null,
  facesByPhoto: {},
  centroids: {},
  nextClusterId: 0,
  identityMatches: {},
  identitySuggestions: [],
  identityCorrections: [],
});
