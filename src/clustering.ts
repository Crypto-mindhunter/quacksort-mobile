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
  const find = (value: number): number => {
    let current = value;
    while (parent[current] !== current) current = parent[current];
    return current;
  };
  const union = (left: number, right: number) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot === rightRoot) return;
    const leftPhotos = new Set<string>();
    const rightPhotos = new Set<string>();
    for (let index = 0; index < unassigned.length; index += 1) {
      const photoId = unassigned[index].observation.photoId;
      if (!photoId) continue;
      if (find(index) === leftRoot) leftPhotos.add(photoId);
      if (find(index) === rightRoot) rightPhotos.add(photoId);
    }
    if ([...leftPhotos].some((photoId) => rightPhotos.has(photoId))) return;
    parent[rightRoot] = leftRoot;
  };
  for (let left = 0; left < unassigned.length; left += 1) {
    for (let right = left + 1; right < unassigned.length; right += 1) {
      if (
        (!unassigned[left].observation.photoId ||
          !unassigned[right].observation.photoId ||
          unassigned[left].observation.photoId !== unassigned[right].observation.photoId) &&
        cosine(
          unassigned[left].observation.embedding,
          unassigned[right].observation.embedding,
        ) >= STRONG_CLUSTER_THRESHOLD
      ) {
        union(left, right);
      }
    }
  }
  for (let left = 0; left < unassigned.length; left += 1) {
    let leftBestIndex = -1;
    let leftBestSimilarity = CLUSTER_THRESHOLD;
    for (let right = 0; right < unassigned.length; right += 1) {
      if (
        right === left ||
        (unassigned[left].observation.photoId &&
          unassigned[right].observation.photoId &&
          unassigned[left].observation.photoId === unassigned[right].observation.photoId)
      ) continue;
      const similarity = cosine(
        unassigned[left].observation.embedding,
        unassigned[right].observation.embedding,
      );
      if (similarity >= leftBestSimilarity) {
        leftBestSimilarity = similarity;
        leftBestIndex = right;
      }
    }
    if (leftBestIndex === -1) continue;
    let rightBestIndex = -1;
    let rightBestSimilarity = CLUSTER_THRESHOLD;
    for (let index = 0; index < unassigned.length; index += 1) {
      if (
        index === leftBestIndex ||
        (unassigned[leftBestIndex].observation.photoId &&
          unassigned[index].observation.photoId &&
          unassigned[leftBestIndex].observation.photoId ===
            unassigned[index].observation.photoId)
      ) continue;
      const similarity = cosine(
        unassigned[leftBestIndex].observation.embedding,
        unassigned[index].observation.embedding,
      );
      if (similarity >= rightBestSimilarity) {
        rightBestSimilarity = similarity;
        rightBestIndex = index;
      }
    }
    if (rightBestIndex === left) union(left, leftBestIndex);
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
        const similarity = cosine(leftGroup.centroid, rightGroup.centroid);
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
