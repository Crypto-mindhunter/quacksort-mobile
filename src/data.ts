export type Person = {
  id: string;
  name: string;
  initials: string;
  photos: number;
  confidence: number;
  color: string;
  avatarUrl?: string;
  enrollmentId?: string;
};

export const personColors = [
  '#B45E7B',
  '#1F6F78',
  '#D47B4B',
  '#6375A8',
  '#688A64',
  '#9C6B9A',
  '#4C8EA0',
  '#BC7E57',
];

export const albumPalettes = [
  ['#F6CFA0', '#A9C9BE'],
  ['#B9D8D2', '#E8C2A4'],
  ['#6D668E', '#D98F79'],
  ['#D8B28E', '#7FA79E'],
] as const;
