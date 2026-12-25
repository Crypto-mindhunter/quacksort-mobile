import { cosine } from './clustering';
import type {
  EventEnrollment,
  IdentityCorrection,
  IdentitySuggestion,
  IdentityUpdate,
} from './identityTypes';
import type { LocalSortState } from './sortTypes';

export const ENROLLMENT_MAX_DISTANCE = 0.45;
export const ENROLLMENT_AMBIGUITY_MARGIN = 0.03;
const MAX_MEMBERS = 32;

function centroid(faces: LocalSortState['facesByPhoto'][string]): number[] {
  if (!faces.length) return [];
  const values = Array.from({ length: faces[0].embedding.length }, (_, index) =>
    faces.reduce((sum, face) => sum + face.embedding[index], 0) / faces.length,
  );
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  return norm ? values.map((value) => value / norm) : values;
}

export function matchEnrollments(
  state: LocalSortState,
  enrollments: EventEnrollment[],
): IdentityUpdate {
  const corrections = state.identityCorrections || [];
  const previousMatches = state.identityMatches || {};
  const matches: IdentityUpdate['matches'] = {};
  const suggestions: IdentitySuggestion[] = [];
  const groups = new Map<number, LocalSortState['facesByPhoto'][string]>();

  Object.values(state.facesByPhoto).forEach((faces) => {
    faces.forEach((face) => {
      if (face.cluster < 0) return;
      if (!groups.has(face.cluster)) groups.set(face.cluster, []);
      groups.get(face.cluster)?.push(face);
    });
  });

  groups.forEach((faces, clusterId) => {
    if (!enrollments.length || faces.length < 2) return;
    const confirmed = corrections.find(
      (correction) =>
        correction.clusterId === clusterId && correction.decision === 'confirm',
    );
    if (confirmed) {
      const enrollment = enrollments.find((item) => item.id === confirmed.enrollmentId);
      if (enrollment) {
        matches[String(clusterId)] = {
          enrollmentId: enrollment.id,
          name: enrollment.name,
          distance: previousMatches[String(clusterId)]?.distance || 0,
          source: 'confirmed',
          alias: confirmed.alias,
        };
        return;
      }
    }

    const groupCentroid = centroid(faces);
    const sampledMembers = faces.filter(
      (_, index) => index % Math.max(1, Math.ceil(faces.length / MAX_MEMBERS)) === 0,
    ).slice(0, MAX_MEMBERS);
    const candidates = enrollments.map((enrollment) => {
      const centroidDistance = Math.max(
        0,
        Math.min(2, 1 - cosine(groupCentroid, enrollment.embedding)),
      );
      const memberDistances = sampledMembers
        .map((face) => Math.max(0, Math.min(2, 1 - cosine(face.embedding, enrollment.embedding))))
        .sort((left, right) => left - right)
        .slice(0, 3);
      const memberDistance = memberDistances.length
        ? memberDistances.reduce((sum, distance) => sum + distance, 0) /
          memberDistances.length
        : 2;
      return {
        enrollmentId: enrollment.id,
        name: enrollment.name,
        distance: (centroidDistance + memberDistance) / 2,
        centroidDistance,
        memberDistance,
      };
    }).filter((candidate) =>
      !corrections.some(
        (correction: IdentityCorrection) =>
          correction.clusterId === clusterId &&
          correction.enrollmentId === candidate.enrollmentId &&
          correction.decision === 'reject',
      ),
    ).sort((left, right) => left.distance - right.distance);

    const best = candidates[0];
    if (!best) return;
    const second = candidates[1];
    const supported =
      best.centroidDistance <= ENROLLMENT_MAX_DISTANCE &&
      best.memberDistance <= ENROLLMENT_MAX_DISTANCE;
    const ambiguous =
      supported &&
      second !== undefined &&
      second.centroidDistance <= ENROLLMENT_MAX_DISTANCE &&
      second.memberDistance <= ENROLLMENT_MAX_DISTANCE &&
      second.distance - best.distance < ENROLLMENT_AMBIGUITY_MARGIN;

    if (supported && !ambiguous) {
      matches[String(clusterId)] = {
        enrollmentId: best.enrollmentId,
        name: best.name,
        distance: best.distance,
        source: 'automatic',
      };
    } else if (ambiguous || best.distance <= 0.58) {
      suggestions.push({
        clusterId,
        candidates: candidates.slice(0, 3),
        reason: ambiguous
          ? 'Two event people are too close to choose safely.'
          : 'The closest event person needs your confirmation.',
      });
    }
  });

  const proposalsByEnrollment = new Map<string, Array<[string, IdentityUpdate['matches'][string]]>>();
  Object.entries(matches).forEach((entry) => {
    if (entry[1].source !== 'automatic') return;
    const current = proposalsByEnrollment.get(entry[1].enrollmentId) || [];
    current.push(entry);
    proposalsByEnrollment.set(entry[1].enrollmentId, current);
  });
  proposalsByEnrollment.forEach((proposals) => {
    if (proposals.length < 2) return;
    proposals.sort((left, right) => left[1].distance - right[1].distance);
    proposals.forEach(([clusterId, proposal]) => {
      if (suggestions.some((item) => String(item.clusterId) === clusterId)) return;
      delete matches[clusterId];
      suggestions.push({
        clusterId: Number(clusterId),
        candidates: [
          {
            enrollmentId: proposal.enrollmentId,
            name: proposal.name,
            distance: proposal.distance,
            centroidDistance: proposal.distance,
            memberDistance: proposal.distance,
          },
        ],
        reason: 'One event person appears to match multiple local groups.',
      });
    });
  });

  return { matches, suggestions, corrections };
}
