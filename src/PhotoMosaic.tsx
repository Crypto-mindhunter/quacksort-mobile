import { LinearGradient } from 'expo-linear-gradient';
import { Image, StyleSheet, View } from 'react-native';

const eventPhotos = [
  require('../assets/event-photo-1.webp'),
  require('../assets/event-photo-2.webp'),
  require('../assets/event-photo-3.webp'),
];

export function PhotoMosaic({ compact = false }: { compact?: boolean }) {
  const height = compact ? 108 : 164;
  return (
    <View style={[styles.grid, { height }]}>
      {eventPhotos.map((source, index) => (
        <View key={index} style={[styles.photo, index === 0 && styles.photoLarge]}>
          <Image source={source} style={styles.image} resizeMode="cover" />
          <LinearGradient
            colors={['rgba(18,48,58,0)', 'rgba(18,48,58,.16)']}
            style={styles.tint}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    gap: 5,
    backgroundColor: '#E5ECEA',
  },
  photo: {
    flex: 1,
    overflow: 'hidden',
    borderRadius: 9,
  },
  photoLarge: {
    flex: 1.25,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  tint: {
    ...StyleSheet.absoluteFill,
  },
});
