import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

const palettes = [
  ['#12303A', '#1F6F78'],
  ['#FFC93C', '#F7E4A4'],
  ['#D8E9E5', '#8FB6B0'],
] as const;

export function PhotoMosaic({ compact = false }: { compact?: boolean }) {
  const height = compact ? 108 : 164;
  return (
    <View style={[styles.grid, { height }]}>
      {palettes.map((colors, index) => (
        <View key={index} style={[styles.photo, index === 0 && styles.photoLarge]}>
          <LinearGradient colors={colors} style={styles.image} />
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
});
