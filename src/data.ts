import { ImagePlus, Sparkles, UserPlus, type LucideIcon } from 'lucide-react-native';

export type Person = {
  id: string;
  name: string;
  initials: string;
  photos: number;
  confidence: number;
  color: string;
  avatarUrl?: string;
};

export const people: Person[] = [
  { id: 'maya', name: 'Maya Patel', initials: 'MP', photos: 86, confidence: 98, color: '#B45E7B' },
  { id: 'alex', name: 'Alex Rivera', initials: 'AR', photos: 81, confidence: 97, color: '#1F6F78' },
  { id: 'leo', name: 'Leo Chen', initials: 'LC', photos: 74, confidence: 96, color: '#D47B4B' },
  { id: 'nina', name: 'Nina Shah', initials: 'NS', photos: 68, confidence: 98, color: '#6375A8' },
  { id: 'sam', name: 'Sam Wilson', initials: 'SW', photos: 57, confidence: 94, color: '#688A64' },
  { id: 'ava', name: 'Ava Brooks', initials: 'AB', photos: 43, confidence: 95, color: '#9C6B9A' },
  { id: 'noah', name: 'Noah Kim', initials: 'NK', photos: 39, confidence: 96, color: '#4C8EA0' },
  { id: 'zoe', name: 'Zoe Martin', initials: 'ZM', photos: 32, confidence: 93, color: '#BC7E57' },
];

export const albums = [
  { id: 'ceremony', name: 'Ceremony', photos: 126, kind: 'Auto collection', colors: ['#F6CFA0', '#A9C9BE'] as const },
  { id: 'portraits', name: 'Portraits', photos: 84, kind: 'Created by you', colors: ['#B9D8D2', '#E8C2A4'] as const },
  { id: 'party', name: 'Dance floor', photos: 172, kind: 'Auto collection', colors: ['#6D668E', '#D98F79'] as const },
  { id: 'family', name: 'Family favorites', photos: 64, kind: 'Created by you', colors: ['#D8B28E', '#7FA79E'] as const },
];

export const recentActivity: {
  id: string;
  title: string;
  meta: string;
  time: string;
  icon: LucideIcon;
  color: string;
}[] = [
  {
    id: 'sort',
    title: '248 photos sorted',
    meta: '18 personal galleries updated',
    time: '12 min',
    icon: Sparkles,
    color: '#FFF0BC',
  },
  {
    id: 'enroll',
    title: 'Nina was enrolled',
    meta: 'Face match confidence 98%',
    time: '1 hr',
    icon: UserPlus,
    color: '#DCEFEA',
  },
  {
    id: 'import',
    title: 'New photos imported',
    meta: 'Wedding reception folder',
    time: '2 hr',
    icon: ImagePlus,
    color: '#E5E7F4',
  },
];
