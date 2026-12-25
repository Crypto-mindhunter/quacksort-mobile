import type { ApiPhoto } from './api';
import type { Person } from './data';

export type ConnectionEdge = {
  id: string;
  from: Person;
  to: Person;
  photoIds: string[];
  weight: number;
  repeated: boolean;
};

export type PhotoGroup = {
  id: string;
  personIds: number[];
  people: Person[];
  photoIds: string[];
  photoCount: number;
};

export type ConnectionGraph = {
  edges: ConnectionEdge[];
  groups: PhotoGroup[];
  connectedPeople: number;
  strongestWeight: number;
};

function localPerson(person: Person): number | null {
  if (!person.id.startsWith('local-')) return null;
  const id = Number(person.id.replace('local-', ''));
  return Number.isInteger(id) ? id : null;
}

export function buildLocalConnections(
  photos: ApiPhoto[],
  people: Person[],
): ConnectionGraph {
  const personById = new Map<number, Person>();
  people.forEach((person) => {
    const id = localPerson(person);
    if (id !== null) personById.set(id, person);
  });
  const edgePhotos = new Map<string, Set<string>>();
  const groupPhotos = new Map<string, Set<string>>();

  photos.forEach((photo) => {
    const ids = [...new Set(photo.person_ids)]
      .filter((id) => personById.has(id))
      .sort((left, right) => left - right);
    if (ids.length < 2) return;
    groupPhotos.set(
      ids.join(','),
      new Set([...(groupPhotos.get(ids.join(',')) || []), photo.id]),
    );
    for (let left = 0; left < ids.length; left += 1) {
      for (let right = left + 1; right < ids.length; right += 1) {
        const key = `${ids[left]}:${ids[right]}`;
        const existing = edgePhotos.get(key) || new Set<string>();
        existing.add(photo.id);
        edgePhotos.set(key, existing);
      }
    }
  });

  const edges = [...edgePhotos]
    .map(([id, photoIds]) => {
      const [fromId, toId] = id.split(':').map(Number);
      const from = personById.get(fromId);
      const to = personById.get(toId);
      if (!from || !to) return null;
      return {
        id,
        from,
        to,
        photoIds: [...photoIds],
        weight: photoIds.size,
        repeated: photoIds.size >= 2,
      };
    })
    .filter((edge): edge is ConnectionEdge => edge !== null)
    .sort((left, right) => right.weight - left.weight);

  const groups = [...groupPhotos]
    .map(([key, photoIds]) => {
      const ids = key.split(',').map(Number);
      const members = ids
        .map((id) => personById.get(id))
        .filter((person): person is Person => Boolean(person));
      if (members.length < 2) return null;
      return {
        id: key,
        personIds: ids,
        people: members,
        photoIds: [...photoIds],
        photoCount: photoIds.size,
      };
    })
    .filter((group): group is PhotoGroup => group !== null)
    .sort((left, right) =>
      right.photoCount - left.photoCount ||
      right.people.length - left.people.length,
    );

  return {
    edges,
    groups,
    connectedPeople: new Set(
      edges.flatMap((edge) => [edge.from.id, edge.to.id]),
    ).size,
    strongestWeight: edges[0]?.weight || 0,
  };
}
