import { FlatList, Pressable, Text, View } from 'react-native';
import { Sparkles } from 'lucide-react-native';
import type { ApiPhoto } from '../api';
import { SmartImage } from './SmartImage';
import { colors } from '../theme';
import { StyleSheet } from 'react-native';
import { absoluteApiUrl } from '../api';

type Props = {
  photos: ApiPhoto[];
  onOpen: (photo: ApiPhoto) => void;
  selectedIds?: string[];
  compact?: boolean;
};

export function VirtualPhotoGrid({
  photos,
  onOpen,
  selectedIds = [],
  compact = false,
}: Props) {
  return (
    <FlatList
      data={photos}
      numColumns={2}
      nestedScrollEnabled
      keyExtractor={(photo) => photo.id}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      updateCellsBatchingPeriod={32}
      windowSize={3}
      removeClippedSubviews
      showsVerticalScrollIndicator
      contentContainerStyle={styles.content}
      columnWrapperStyle={styles.row}
      style={[
        styles.list,
        compact && styles.compactList,
      ]}
      renderItem={({ item: photo }) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${photo.original_name}`}
          onPress={() => onOpen(photo)}
          style={({ pressed }) => [
            styles.tile,
            pressed && styles.pressed,
          ]}
        >
          <SmartImage
            source={
              photo.local_thumbnail ?? {
                uri: absoluteApiUrl(photo.thumbnail_url),
              }
            }
            style={styles.image}
            resizeMode="cover"
          />
          {selectedIds.includes(photo.id) ? (
            <View style={styles.selected} />
          ) : null}
          <View style={styles.score}>
            <Sparkles size={10} color={colors.yellow} />
            <Text style={styles.scoreText}>
              {Math.round((photo.raw_quality.total_score || 0) * 100)}
            </Text>
          </View>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    height: 520,
  },
  compactList: {
    height: 390,
  },
  content: {
    paddingBottom: 8,
  },
  row: {
    gap: 9,
    marginBottom: 9,
  },
  tile: {
    flex: 1,
    aspectRatio: 0.92,
    borderRadius: 17,
    overflow: 'hidden',
    backgroundColor: colors.canvasDark,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  selected: {
    position: 'absolute',
    inset: 0,
    borderWidth: 3,
    borderColor: colors.teal,
    borderRadius: 17,
  },
  score: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(18,48,58,.86)',
  },
  scoreText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '900',
  },
  pressed: {
    opacity: 0.8,
  },
});
