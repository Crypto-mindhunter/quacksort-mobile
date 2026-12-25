export type ClusterObservation = {
  embedding: number[];
  cluster: number;
  photoId?: string;
};

export const CLUSTER_THRESHOLD = 0.25;
const STRONG_CLUSTER_THRESHOLD = 0.5;
const FRAGMENT_MERGE_THRESHOLD = 0.08;

export function cosine(left: number[], right: number[]): number {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }
  return dot / Math.sqrt(leftNorm * rightNorm);
}

function normalizedDot(left: number[], right: number[]): number {
  let dot = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
  }
  return dot;
}

export function assignStableClusters<T extends ClusterObservation>(
  observations: T[],
  centroids: Record<string, number[]>,
  startingClusterId: number,
): number {
  const claimedCentroids = new Set<string>();
  for (const observation of observations) {
    let bestCluster = -1;
    let bestSimilarity = CLUSTER_THRESHOLD;
    for (const [cluster, centroid] of Object.entries(centroids)) {
      const similarity = cosine(observation.embedding, centroid);
      if (similarity >= bestSimilarity) {
        bestSimilarity = similarity;
        bestCluster = Number(cluster);
      }
    }
    observation.cluster = bestCluster;
    const claim = observation.photoId ? `${observation.photoId}:${observation.cluster}` : null;
    if (claim && bestCluster >= 0 && claimedCentroids.has(claim)) {
      observation.cluster = -1;
    } else if (claim && bestCluster >= 0) {
      claimedCentroids.add(claim);
    }
  }

  const unassigned = observations
    .map((observation, index) => ({ observation, index }))
    .filter(({ observation }) => observation.cluster === -1);
  const parent = unassigned.map((_, index) => index);
  const rootPhotos = unassigned.map(({ observation }) =>
    observation.photoId ? new Set([observation.photoId]) : new Set<string>(),
  );
  const find = (value: number): number => {
    let current = value;
    while (parent[current] !== current) current = parent[current];
    let compressed = value;
    while (parent[compressed] !== current) {
      const next = parent[compressed];
      parent[compressed] = current;
      compressed = next;
    }
    return current;
  };
  const union = (left: number, right: number) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    if ([...rootPhotos[leftRoot]].some((photoId) => rootPhotos[rightRoot].has(photoId))) return;
    parent[rightRoot] = leftRoot;
    rootPhotos[rightRoot].forEach((photoId) => rootPhotos[leftRoot].add(photoId));
    rootPhotos[rightRoot].clear();
  };
  const nearestIndex = unassigned.map(() => -1);
  const nearestSimilarity = unassigned.map(() => CLUSTER_THRESHOLD);
  for (let left = 0; left < unassigned.length; left += 1) {
    for (let right = left + 1; right < unassigned.length; right += 1) {
      if (
        !unassigned[left].observation.photoId ||
          !unassigned[right].observation.photoId ||
          unassigned[left].observation.photoId !== unassigned[right].observation.photoId
      ) {
        const similarity = normalizedDot(
          unassigned[left].observation.embedding,
          unassigned[right].observation.embedding,
        );
        if (similarity >= nearestSimilarity[left]) {
          nearestSimilarity[left] = similarity;
          nearestIndex[left] = right;
        }
        if (similarity >= nearestSimilarity[right]) {
          nearestSimilarity[right] = similarity;
          nearestIndex[right] = left;
        }
        if (similarity >= STRONG_CLUSTER_THRESHOLD) union(left, right);
      }
    }
  }
  for (let left = 0; left < unassigned.length; left += 1) {
    const right = nearestIndex[left];
    if (right >= 0 && nearestIndex[right] === left) union(left, right);
  }
  const rootToCluster = new Map<number, number>();
  let nextClusterId = startingClusterId;
  unassigned.forEach(({ observation }, index) => {
    const root = find(index);
    if (!rootToCluster.has(root)) {
      rootToCluster.set(root, nextClusterId);
      nextClusterId += 1;
    }
    observation.cluster = rootToCluster.get(root) as number;
  });
  const fragments = new Map<number, T[]>();
  observations.forEach((observation) => {
    if (!fragments.has(observation.cluster)) fragments.set(observation.cluster, []);
    fragments.get(observation.cluster)?.push(observation);
  });
  const groupMetadata = [...fragments]
    .map(([cluster, faces]) => ({
    cluster,
    faces,
    photos: new Set(faces.map((face) => face.photoId).filter(Boolean)),
    centroid: normalizedCentroid(faces.map((face) => face.embedding)),
    }))
    .filter((group) => {
      if (group.photos.size >= 2) return true;
      group.faces.forEach((face) => {
        face.cluster = -1;
      });
      return false;
    });
  let merge = true;
  while (merge) {
    merge = false;
    let best:
      | { similarity: number; left: (typeof groupMetadata)[number]; right: (typeof groupMetadata)[number] }
      | undefined;
    for (let left = 0; left < groupMetadata.length; left += 1) {
      for (let right = left + 1; right < groupMetadata.length; right += 1) {
        const leftGroup = groupMetadata[left];
        const rightGroup = groupMetadata[right];
        if (!leftGroup.faces.length || !rightGroup.faces.length) continue;
        if ([...leftGroup.photos].some((photoId) => rightGroup.photos.has(photoId))) continue;
        const similarity = normalizedDot(leftGroup.centroid, rightGroup.centroid);
        if (
          similarity >= FRAGMENT_MERGE_THRESHOLD &&
          (!best || similarity > best.similarity)
        ) {
          best = { similarity, left: leftGroup, right: rightGroup };
        }
      }
    }
    if (best) {
      const survivor = best.left.cluster < best.right.cluster ? best.left : best.right;
      const absorbed = survivor === best.left ? best.right : best.left;
      absorbed.faces.forEach((face) => {
        face.cluster = survivor.cluster;
      });
      survivor.faces.push(...absorbed.faces);
      survivor.photos = new Set([...survivor.photos, ...absorbed.photos]);
      survivor.centroid = normalizedCentroid(survivor.faces.map((face) => face.embedding));
      absorbed.faces = [];
      absorbed.photos.clear();
      merge = true;
    }
  }
  return nextClusterId;
}

function normalizedCentroid(embeddings: number[][]): number[] {
  if (!embeddings.length) return [];
  const centroid = Array.from({ length: embeddings[0].length }, (_, dimension) =>
    embeddings.reduce((sum, embedding) => sum + embedding[dimension], 0) /
    embeddings.length,
  );
  const norm = Math.sqrt(centroid.reduce((sum, value) => sum + value * value, 0));
  return norm ? centroid.map((value) => value / norm) : centroid;
}
