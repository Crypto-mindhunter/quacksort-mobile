export type EventEnrollment = {
  id: string;
  name: string;
  embedding: number[];
  quality: number;
};

export type IdentityCandidate = {
  enrollmentId: string;
  name: string;
  distance: number;
  centroidDistance: number;
  memberDistance: number;
};

export type IdentityMatch = {
  enrollmentId: string;
  name: string;
  distance: number;
  source: 'automatic' | 'confirmed';
  alias?: string;
};

export type IdentitySuggestion = {
  clusterId: number;
  candidates: IdentityCandidate[];
  reason: string;
};

export type IdentityCorrection = {
  clusterId: number;
  enrollmentId: string;
  decision: 'confirm' | 'reject';
  alias?: string;
  updatedAt: string;
  syncedAt?: string;
};

export type IdentityUpdate = {
  matches: Record<string, IdentityMatch>;
  suggestions: IdentitySuggestion[];
  corrections: IdentityCorrection[];
};
