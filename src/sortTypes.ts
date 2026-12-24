export type StoredFace = {
  embedding: number[];
  cluster: number;
  thumbnailUri?: string;
  score?: number;
};

export type LocalSortState = {
  modelVersion: string | null;
  facesByPhoto: Record<string, StoredFace[]>;
  centroids: Record<string, number[]>;
  nextClusterId: number;
};

export const emptyLocalSortState = (): LocalSortState => ({
  modelVersion: null,
  facesByPhoto: {},
  centroids: {},
  nextClusterId: 0,
});
