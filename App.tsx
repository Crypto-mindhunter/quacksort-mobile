import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  finishSortingService,
  getSortingServiceState,
  ownsSortingServiceRun,
  startSortingService,
  stopSortingService,
  updateSortingServiceProgress,
} from 'quacksort-sort-service';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as SystemUI from 'expo-system-ui';
import {
  Archive,
  ArrowLeft,
  Bell,
  Bug,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Download,
  FolderHeart,
  GalleryHorizontalEnd,
  Grid2X2,
  HeartHandshake,
  Home,
  ImagePlus,
  Images,
  Link2,
  ListFilter,
  LockKeyhole,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  QrCode,
  Search,
  Send,
  Settings2,
  Share2,
  ShieldCheck,
  Sparkles,
  Upload,
  UserPlus,
  Users,
  WandSparkles,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Dimensions,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { albumPalettes, personColors, type Person } from './src/data';
import { PhotoMosaic } from './src/PhotoMosaic';
import { colors } from './src/theme';
import { SmartImage } from './src/ui/SmartImage';
import { VirtualPhotoGrid } from './src/ui/VirtualPhotoGrid';
import packageInfo from './package.json';
import {
  APP_DISPLAY_NAME,
  APP_VARIANT,
  CURRENT_BUILD_ID,
  checkForAppUpdate,
  downloadAndInstallAppUpdate,
} from './src/updates';
import {
  clearAllLocalPhotos,
  clearTemporaryFiles,
  getLocalStorageUsage,
  loadLocalLibrary,
  removeStoredPhoto,
  saveLocalLibrary,
  storeAvatarPhoto,
  storePickerPhoto,
  type LocalStorageUsage,
} from './src/localLibrary';
import {
  downloadSortingResources,
  LocalSortCancelledError,
  localClusterConfidence,
  localClusterAvatar,
  recalculateLocalCentroids,
  sortPhotosOnDevice,
  sortingResourcesReady,
  type LocalSortControl,
} from './src/sortingEngine';
import { emptyLocalSortState, type LocalSortState } from './src/sortTypes';
import {
  absoluteApiUrl,
  createEvent as createBackendEvent,
  createAlbum as createBackendAlbum,
  getSortJob,
  getSyncManifest,
  healthCheck,
  listAlbums,
  listEvents,
  listPeople,
  listPersonPhotos,
  listPhotos,
  listIdentityTemplates,
  saveIdentityCorrection,
  startSort,
  uploadPhotos,
  joinByEventCode,
  updatePhotoFavorites,
  type ApiAlbum,
  type ApiEvent,
  type ApiPerson,
  type ApiPhoto,
  type SortJob,
  getAlbum,
  DEMO_MODE,
} from './src/api';
import type {
  EventEnrollment,
  IdentitySuggestion,
} from './src/identityTypes';
import { matchEnrollments } from './src/identityMatching';
import {
  downloadSemanticResources,
  findPhotosForPrompt,
  indexPhotosForSemanticAlbums,
  semanticModelSizeMb,
  semanticResourcesReady,
} from './src/semanticEngine';
import {
  buildLocalConnections,
  type ConnectionGraph,
} from './src/connections';

type Screen = 'home' | 'sort' | 'people' | 'albums' | 'more';
type AlbumCreationMode =
  | 'selected'
  | 'best'
  | 'favorites'
  | 'all'
  | 'semantic';
type Sheet =
  | 'events'
  | 'createEvent'
  | 'join'
  | 'enroll'
  | 'person'
  | 'groups'
  | 'connections'
  | 'gallery'
  | 'privacy'
  | 'notifications'
  | 'createAlbum'
  | 'share'
  | 'profile'
  | 'album'
  | 'addToAlbum'
  | 'storage'
  | null;

const { width: windowWidth } = Dimensions.get('window');
const wideLayout = windowWidth > 700;
const nativeAnimations = Platform.OS !== 'web';
const brandDuck = require('./assets/brand-duck.webp');
const MIN_PERSON_PHOTOS = 2;

function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduceMotion;
}

function appTap() {
  if (Platform.OS !== 'web') {
    void Haptics.selectionAsync();
  }
}

function IconButton({
  icon: Icon,
  onPress,
  label,
  dark = false,
  showIndicator = false,
}: {
  icon: LucideIcon;
  onPress: () => void;
  label: string;
  dark?: boolean;
  showIndicator?: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => {
        appTap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.iconButton,
        dark && styles.iconButtonDark,
        pressed && styles.pressed,
      ]}
    >
      <Icon size={20} color={dark ? colors.white : colors.ink} strokeWidth={2.2} />
      {showIndicator ? <View style={styles.notificationIndicator} /> : null}
    </Pressable>
  );
}

function Avatar({
  person,
  size = 50,
}: {
  person: Pick<Person, 'initials' | 'color' | 'avatarUrl'>;
  size?: number;
}) {
  return (
    <View
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: person.color },
      ]}
    >
      {person.avatarUrl ? (
        <SmartImage source={{ uri: person.avatarUrl }} style={styles.avatarImage} resizeMode="cover" />
      ) : (
        <Text style={[styles.avatarText, { fontSize: size * 0.31 }]}>{person.initials}</Text>
      )}
    </View>
  );
}

function Button({
  children,
  onPress,
  variant = 'primary',
  icon: Icon,
  disabled = false,
}: {
  children: ReactNode;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'quiet';
  icon?: LucideIcon;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={() => {
        appTap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        styles[`button_${variant}`],
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      {Icon ? <Icon size={18} color={variant === 'primary' ? colors.ink : colors.teal} /> : null}
      <Text style={[styles.buttonText, styles[`buttonText_${variant}`]]}>{children}</Text>
    </Pressable>
  );
}

function SectionTitle({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionTitleRow}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {action && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Text style={styles.sectionAction}>{action}</Text>
        </Pressable>
      ) : action ? (
        <Text style={styles.sectionMeta}>{action}</Text>
      ) : null}
    </View>
  );
}

function Reveal({
  index = 0,
  style,
  children,
}: {
  index?: number;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translate = useRef(new Animated.Value(12)).current;
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(1);
      translate.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 260,
        delay: Math.min(index, 8) * 42,
        useNativeDriver: nativeAnimations,
      }),
      Animated.spring(translate, {
        toValue: 0,
        delay: Math.min(index, 8) * 42,
        damping: 18,
        stiffness: 150,
        useNativeDriver: nativeAnimations,
      }),
    ]).start();
  }, [index, opacity, reduceMotion, translate]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY: translate }] }]}>
      {children}
    </Animated.View>
  );
}

function AppHeader({
  screen,
  onBack,
  onShare,
  onProfile,
  onNotifications,
  onBrand,
  onEvent,
  profile,
}: {
  screen: Screen;
  onBack: () => void;
  onShare: () => void;
  onProfile: () => void;
  onNotifications: () => void;
  onBrand: () => void;
  onEvent: () => void;
  profile: { name: string; avatarUri?: string };
}) {
  if (screen !== 'home') {
    const title = screen === 'sort' ? 'Smart sort' : screen[0].toUpperCase() + screen.slice(1);
    return (
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} label="Go home" onPress={onBack} />
        <Text style={styles.headerTitle}>{title}</Text>
        <IconButton icon={Share2} label="Share event" onPress={onShare} />
      </View>
    );
  }

  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="About QuackSort privacy"
        onPress={onBrand}
        style={({ pressed }) => [styles.brandRow, pressed && styles.pressed]}
      >
        <View style={styles.logoFrame}>
          <Image source={brandDuck} style={styles.logoImage} resizeMode="contain" />
        </View>
        <View>
          <Text style={styles.brandText}>QuackSort</Text>
          <Text style={styles.brandTagline}>Your event, organized</Text>
        </View>
      </Pressable>
      <View style={styles.headerActions}>
        <IconButton icon={Images} label="Current event" onPress={onEvent} showIndicator />
        <IconButton
          icon={Bell}
          label="Notifications"
          onPress={onNotifications}
          showIndicator
        />
        <Pressable
          accessibilityLabel="Open profile"
          accessibilityRole="button"
          onPress={onProfile}
          style={({ pressed }) => [styles.profileButton, pressed && styles.pressed]}
        >
          {profile.avatarUri ? (
            <Image source={{ uri: profile.avatarUri }} style={styles.profileImage} resizeMode="cover" />
          ) : (
            <Text style={styles.profileText}>
              {profile.name
                .split(' ')
                .map((part) => part[0])
                .join('')
                .slice(0, 2)
                .toUpperCase() || 'ME'}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function HomeScreen({
  backendEvent,
  backendPhotos,
  backendPeople,
  onOpenPhoto,
  onImportPhotos,
  favoritePhotoIds,
  selectedPhotoIds,
  onToggleSelection,
  onClearSelection,
  onBatchFavorite,
  onBatchDelete,
  onBatchAlbum,
  importProgress,
  onCancelImport,
}: {
  backendEvent: ApiEvent | null;
  backendPhotos: ApiPhoto[] | null;
  backendPeople: Person[] | null;
  onOpenPhoto: (photo: ApiPhoto) => void;
  onImportPhotos: () => void;
  favoritePhotoIds: string[];
  selectedPhotoIds: string[];
  onToggleSelection: (photoId: string) => void;
  onClearSelection: () => void;
  onBatchFavorite: () => void;
  onBatchDelete: () => void;
  onBatchAlbum: () => void;
  importProgress: { completed: number; total: number } | null;
  onCancelImport: () => void;
}) {
  const libraryPhotos = backendPhotos || [];
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'favorites' | 'pending'>('all');
  const duckFloat = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReduceMotion();
  const sortedCount = libraryPhotos.filter((photo) => photo.status === 'done').length;
  const pendingCount = libraryPhotos.length - sortedCount;
  const filteredPhotos = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return libraryPhotos.filter((photo) => {
      const matchesQuery =
        !normalized || photo.original_name.toLocaleLowerCase().includes(normalized);
      const matchesFilter =
        filter === 'all' ||
        (filter === 'favorites' && favoritePhotoIds.includes(photo.id)) ||
        (filter === 'pending' && photo.status !== 'done');
      return matchesQuery && matchesFilter;
    });
  }, [favoritePhotoIds, filter, libraryPhotos, query]);

  useEffect(() => {
    if (reduceMotion) {
      duckFloat.setValue(0);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(duckFloat, {
          toValue: -7,
          duration: 950,
          useNativeDriver: nativeAnimations,
        }),
        Animated.timing(duckFloat, {
          toValue: 0,
          duration: 950,
          useNativeDriver: nativeAnimations,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [duckFloat, reduceMotion]);

  const header = (
    <>
      {backendEvent ? (
        <View style={styles.homeSortSummary}>
          <View style={styles.homeSortIcon}>
            {pendingCount ? (
              <WandSparkles size={18} color={colors.tealDark} />
            ) : (
              <Check size={18} color={colors.tealDark} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.homeSortEyebrow}>YOUR LOCAL GALLERY</Text>
            <Text style={styles.homeSortTitle}>
              {sortedCount}/{libraryPhotos.length} photos organized
            </Text>
            <Text style={styles.homeSortMeta}>
              {pendingCount
                ? `${pendingCount} waiting for the face-sorting pipeline`
                : `${backendPeople?.length ?? backendEvent.people_count} people found`}
            </Text>
          </View>
          <ChevronRight size={18} color={colors.muted} />
        </View>
      ) : null}

      <LinearGradient colors={['#FFF9DF', '#FFFFFF']} style={styles.homeImportHero}>
        <View style={styles.homeImportCopy}>
          <Text style={styles.homeImportKicker}>LET’S FILL YOUR GALLERY</Text>
          <Text style={styles.homeImportHeroTitle}>Your memories. Right here.</Text>
          <Text style={styles.homeImportHeroText}>
            Choose photos from this phone. They stay available after you close the app.
          </Text>
          <Button icon={ImagePlus} onPress={onImportPhotos}>
            Add device photos
          </Button>
        </View>
        <View style={styles.homeImportArt}>
          <View style={styles.homeImportSparkle}>
            <Sparkles size={15} color={colors.yellow} />
          </View>
          <Animated.View
            style={[
              styles.homeImportDuckWrap,
              { transform: [{ translateY: duckFloat }, { rotate: '-5deg' }] },
            ]}
          >
            <Image source={brandDuck} style={styles.homeImportDuck} resizeMode="contain" />
          </Animated.View>
          <View style={styles.homeImportPhotoCardOne}>
            <Images size={22} color={colors.teal} />
          </View>
          <View style={styles.homeImportPhotoCardTwo}>
            <ImagePlus size={19} color={colors.yellow} />
          </View>
        </View>
      </LinearGradient>

      <SectionTitle title="All photos" action={`${filteredPhotos.length} shown`} />
      {selectedPhotoIds.length ? (
        <View style={styles.batchToolbar}>
          <Text style={styles.batchCount}>{selectedPhotoIds.length} selected</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Favorite selected photos" onPress={onBatchFavorite}>
            <HeartHandshake size={19} color={colors.tealDark} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Add selected photos to album" onPress={onBatchAlbum}>
            <FolderHeart size={19} color={colors.tealDark} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Delete selected photos" onPress={onBatchDelete}>
            <X size={19} color="#9C3C32" />
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onClearSelection}>
            <Text style={styles.batchDone}>Done</Text>
          </Pressable>
        </View>
      ) : null}
      {importProgress ? (
        <View style={styles.importProgress}>
          <View style={{ flex: 1 }}>
            <Text style={styles.batchCount}>
              Importing {importProgress.completed}/{importProgress.total}
            </Text>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.round(
                      importProgress.completed / Math.max(1, importProgress.total) * 100,
                    )}%`,
                  },
                ]}
              />
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={onCancelImport}>
            <Text style={styles.batchDone}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.librarySearch}>
        <Search size={17} color={colors.muted} />
        <TextInput
          accessibilityLabel="Search photos"
          placeholder="Search photos"
          placeholderTextColor={colors.muted}
          value={query}
          onChangeText={setQuery}
          style={styles.librarySearchInput}
        />
      </View>
      <View style={styles.libraryFilters}>
        {(['all', 'favorites', 'pending'] as const).map((item) => (
          <Pressable
            key={item}
            accessibilityRole="button"
            accessibilityState={{ selected: filter === item }}
            onPress={() => setFilter(item)}
            style={[styles.libraryFilter, filter === item && styles.libraryFilterActive]}
          >
            <Text
              style={[
                styles.libraryFilterText,
                filter === item && styles.libraryFilterTextActive,
              ]}
            >
              {item === 'all' ? 'All' : item === 'favorites' ? 'Favorites' : 'Pending'}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );

  return (
    <FlatList
      data={filteredPhotos}
      numColumns={3}
      keyExtractor={(photo) => photo.id}
      ListHeaderComponent={header}
      ListEmptyComponent={
        <View style={styles.libraryEmpty}>
          <Images size={26} color={colors.muted} />
          <Text style={styles.emptyTitle}>No photos found</Text>
          <Text style={styles.emptyText}>Try another search or choose a different filter.</Text>
        </View>
      }
      renderItem={({ item: photo, index }) => (
        <Reveal index={index} style={styles.homePhotoTile}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              selectedPhotoIds.length
                ? `${selectedPhotoIds.includes(photo.id) ? 'Deselect' : 'Select'} ${photo.original_name}`
                : `Open ${photo.original_name}`
            }
            onLongPress={() => onToggleSelection(photo.id)}
            onPress={() =>
              selectedPhotoIds.length ? onToggleSelection(photo.id) : onOpenPhoto(photo)
            }
            style={({ pressed }) => [styles.homePhotoPressable, pressed && styles.pressed]}
          >
            <SmartImage
              source={photo.local_thumbnail ?? { uri: absoluteApiUrl(photo.thumbnail_url) }}
              style={styles.homePhotoImage}
              resizeMode="cover"
            />
              {selectedPhotoIds.includes(photo.id) ? (
                <View style={styles.photoSelection}>
                  <Check size={14} color={colors.white} />
                </View>
              ) : null}
            {favoritePhotoIds.includes(photo.id) ? (
              <View style={styles.homePhotoFavorite}>
                <HeartHandshake size={12} color={colors.yellow} />
              </View>
            ) : null}
            <View
              style={[
                styles.homePhotoScore,
                photo.status !== 'done' && styles.homePhotoScorePending,
                photo.status === 'failed' && styles.homePhotoScoreFailed,
              ]}
            >
              {photo.status === 'done' ? (
                <Sparkles size={10} color={colors.yellow} />
              ) : null}
              <Text
                style={[
                  styles.homePhotoScoreText,
                  photo.status === 'pending' && styles.homePhotoScoreTextPending,
                ]}
              >
                {photo.status === 'done'
                  ? Math.round((photo.raw_quality.total_score || 0) * 100)
                  : photo.status === 'failed'
                    ? 'Failed'
                    : 'Pending'}
              </Text>
            </View>
          </Pressable>
        </Reveal>
      )}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      removeClippedSubviews={Platform.OS === 'android'}
      scrollEventThrottle={16}
      overScrollMode="never"
      bounces={false}
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior="never"
      columnWrapperStyle={styles.homePhotoRow}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      windowSize={5}
    />
  );
}

function SortScreen({
  eventId,
  eventPhotoCount,
  backendEvent,
  backendPhotos,
  peopleCount,
  onRefresh,
  onNotify,
  onDevicePhotosSelected,
  onLocalPhotosSorted,
  localSortState,
  eventEnrollments,
}: {
  eventId: string | null;
  eventPhotoCount: number;
  backendEvent: ApiEvent | null;
  backendPhotos: ApiPhoto[] | null;
  peopleCount: number;
  onRefresh: () => void;
  onNotify: (message: string) => void;
  onDevicePhotosSelected: (assets: ImagePicker.ImagePickerAsset[]) => Promise<number>;
  onLocalPhotosSorted: (photos: ApiPhoto[], sortState: LocalSortState) => void;
  localSortState: LocalSortState;
  eventEnrollments: EventEnrollment[];
}) {
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [activeJob, setActiveJob] = useState<SortJob | null>(null);
  const [importedPhotos, setImportedPhotos] = useState(0);
  const [error, setError] = useState('');
  const [localStatus, setLocalStatus] = useState('');
  const [resourcesReady, setResourcesReady] = useState(false);
  const [downloadingResources, setDownloadingResources] = useState(false);
  const sortControl = useRef<LocalSortControl>({ paused: false, cancelled: false });
  const resumeChecked = useRef(false);

  useEffect(() => {
    setResourcesReady(sortingResourcesReady());
  }, []);

  useEffect(() => {
    if (!activeJob || !eventId) return;
    let stopped = false;
    const poll = async () => {
      try {
        const next = await getSortJob(activeJob.id);
        if (stopped) return;
        setActiveJob(next);
        setProgress(next.progress);
        setError(next.error);
        if (next.status === 'completed') {
          setRunning(false);
          onRefresh();
          onNotify('Smart sort complete');
          if (Platform.OS !== 'web') {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        } else if (next.status === 'error' || next.status === 'cancelled') {
          setRunning(false);
        }
      } catch (jobError) {
        if (!stopped) {
          setRunning(false);
          setError(jobError instanceof Error ? jobError.message : 'Could not read sort progress.');
        }
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 650);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [activeJob?.id, eventId, onNotify, onRefresh]);

  const phase =
    activeJob?.message ||
    localStatus ||
    (progress === 0
      ? 'Ready when you are'
      : progress < 28
        ? 'Reading photo details'
        : progress < 63
          ? 'Finding familiar faces'
          : progress < 100
            ? 'Building personal galleries'
            : 'Everything is sorted');
  const sortedPhotoCount = backendPhotos?.filter((photo) => photo.status === 'done').length || 0;
  const pendingPhotoCount = backendPhotos?.filter((photo) => photo.status === 'pending').length || 0;
  const failedPhotoCount = backendPhotos?.filter((photo) => photo.status === 'failed').length || 0;

  const importFromGallery = async () => {
    setError('');
    const picker = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      quality: 1,
    });
    if (picker.canceled) return;
    const assets = picker.assets.map((asset, index) => ({
      uri: asset.uri,
      name: asset.fileName || `photo-${Date.now()}-${index + 1}.jpg`,
      mimeType: asset.mimeType,
    }));
    if (!eventId) {
      const count = await onDevicePhotosSelected(picker.assets);
      setImportedPhotos(count);
      onNotify(`${count} photos added from this device`);
      return;
    }
    try {
      const result = await uploadPhotos(eventId, assets);
      setImportedPhotos(result.count);
      onNotify(`${result.count} photos added to this event`);
      onRefresh();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Photo upload failed.');
    }
  };

  const beginSort = async () => {
    setError('');
    if (!eventId) {
      if (!resourcesReady) {
        Alert.alert(
          'Download sorting model?',
          'QuackSort needs one 289 MB research model pack. It is downloaded directly from the official InsightFace release into private device storage and is for non-commercial demo use. Wi-Fi is recommended.',
          [
            { text: 'Not now', style: 'cancel' },
            {
              text: 'Download once',
              onPress: async () => {
                setDownloadingResources(true);
                setProgress(0);
                try {
                  await downloadSortingResources((percent) => {
                    setProgress(percent);
                    setActiveJob(null);
                  });
                  setResourcesReady(true);
                  setProgress(0);
                  setError('');
                  onNotify('Sorting model installed. Tap Sort these photos to begin.');
                } catch (downloadError) {
                  setError(
                    downloadError instanceof Error
                      ? downloadError.message
                      : 'Could not download the sorting model.',
                  );
                } finally {
                  setDownloadingResources(false);
                }
              },
            },
          ],
        );
        return;
      }
      sortControl.current = { paused: false, cancelled: false };
      setPaused(false);
      setCancelling(false);
      setRunning(true);
      setProgress(0);
      let serviceFinished = false;
      try {
        if (Platform.OS !== 'web') {
          await activateKeepAwakeAsync('quacksort-local-sort');
          if (Platform.OS === 'android' && Platform.Version >= 33) {
            const permission = await PermissionsAndroid.request(
              PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
            );
            if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
              Alert.alert(
                'Notifications are needed for background sorting',
                'Allow QuackSort notifications so Android can keep the sorting task visible and protect it while the app is minimized.',
                [
                  { text: 'Not now', style: 'cancel' },
                  { text: 'Open settings', onPress: () => void Linking.openSettings() },
                ],
              );
              return;
            }
          }
          await startSortingService();
        }
        const result = await sortPhotosOnDevice(
          backendPhotos || [],
          localSortState,
          (percent, message) => {
            setProgress(percent);
            setLocalStatus(message);
            updateSortingServiceProgress(percent, message);
          },
          (photos, state) => {
            onLocalPhotosSorted(photos, state);
          },
          sortControl.current,
          eventEnrollments,
        );
        onLocalPhotosSorted(result.photos, result.sortState);
        setProgress(100);
        setError('');
        setLocalStatus('');
        await finishSortingService('completed', 'Your photos are organized and ready to view.');
        serviceFinished = true;
        onNotify('On-device face sorting complete');
        if (Platform.OS !== 'web') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      } catch (sortError) {
        if (sortError instanceof LocalSortCancelledError) {
          onLocalPhotosSorted(
            sortError.partialResult.photos,
            sortError.partialResult.sortState,
          );
          setError('');
          setLocalStatus('Sorting stopped. Completed photos were saved.');
          await finishSortingService(
            'cancelled',
            'Sorting stopped. Completed photos were saved.',
          );
          serviceFinished = true;
          onNotify('Sorting stopped. Completed progress was saved');
          return;
        }
        const message = sortError instanceof Error ? sortError.message : 'Local sorting failed.';
        setError(message);
        await finishSortingService('error', message);
        serviceFinished = true;
        if (Platform.OS !== 'web') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        }
      } finally {
        if (Platform.OS !== 'web') {
          if (!serviceFinished) await stopSortingService();
          await deactivateKeepAwake('quacksort-local-sort');
        }
        sortControl.current = { paused: false, cancelled: false };
        setPaused(false);
        setCancelling(false);
        setRunning(false);
      }
      return;
    }
    setProgress(0);
    setRunning(true);
    try {
      const job = await startSort(eventId);
      setActiveJob(job);
      setProgress(job.progress);
    } catch (sortError) {
      setRunning(false);
      setError(sortError instanceof Error ? sortError.message : 'Sorting failed to start.');
    }
  };

  const togglePause = () => {
    if (cancelling || !running) return;
    const nextPaused = !paused;
    sortControl.current.paused = nextPaused;
    setPaused(nextPaused);
    const message = nextPaused
      ? 'Sorting paused. Tap Resume when ready.'
      : 'Resuming photo sorting…';
    setLocalStatus(message);
    updateSortingServiceProgress(progress, message);
  };

  const requestCancel = () => {
    if (!running || cancelling) return;
    Alert.alert(
      'Stop sorting?',
      'The active photo step will finish safely, then sorting will stop. Photos already completed will remain organized.',
      [
        { text: 'Keep sorting', style: 'cancel' },
        {
          text: 'Stop sorting',
          style: 'destructive',
          onPress: () => {
            sortControl.current.cancelled = true;
            sortControl.current.paused = false;
            setPaused(false);
            setCancelling(true);
            setLocalStatus('Stopping after the current photo stage…');
            updateSortingServiceProgress(progress, 'Stopping after the current stage…');
          },
        },
      ],
    );
  };

  useEffect(() => {
    if (
      Platform.OS === 'web' ||
      eventId ||
      resumeChecked.current ||
      running ||
      downloadingResources ||
      !resourcesReady ||
      eventPhotoCount === 0
    ) {
      return;
    }
    resumeChecked.current = true;
    void getSortingServiceState().then((state) => {
      if (!state.running) return;
      setProgress(state.progress);
      setLocalStatus(state.message || 'Recovering sorting progress');
      if (ownsSortingServiceRun()) {
        setRunning(true);
        return;
      }
      setLocalStatus('Resuming from the last saved photo checkpoint…');
      void beginSort();
    }).catch(() => {
      resumeChecked.current = false;
    });
  }, [
    beginSort,
    downloadingResources,
    eventId,
    eventPhotoCount,
    resourcesReady,
    running,
  ]);

  return (
    <ScrollView contentContainerStyle={styles.screenContent} showsVerticalScrollIndicator={false}>
      <Text style={styles.pageIntro}>Turn an entire photo folder into personal galleries.</Text>
      {backendEvent ? (
        <View style={styles.recentSortCard}>
          <View style={styles.recentSortHeader}>
            <View>
              <Text style={styles.cardEyebrow}>RECENT SORT · EVENT CODE</Text>
              <Text style={styles.recentSortTitle}>{backendEvent.name}</Text>
            </View>
            <View style={styles.eventCodePill}>
              <Text style={styles.eventCodePillText}>{backendEvent.invite_code}</Text>
            </View>
          </View>
          <View style={styles.sortMetricGrid}>
            <View style={styles.sortMetric}>
              <Text style={styles.sortMetricValue}>
                {sortedPhotoCount}/{eventPhotoCount}
              </Text>
              <Text style={styles.sortMetricLabel}>Photos sorted</Text>
            </View>
            <View style={styles.sortMetric}>
              <Text style={styles.sortMetricValue}>{backendEvent.face_count}</Text>
              <Text style={styles.sortMetricLabel}>Faces found</Text>
            </View>
            <View style={styles.sortMetric}>
              <Text style={styles.sortMetricValue}>{peopleCount}</Text>
              <Text style={styles.sortMetricLabel}>People found</Text>
            </View>
          </View>
          <Text style={styles.recentSortMeta}>
            {pendingPhotoCount} pending · {failedPhotoCount} failed
            {backendEvent.last_sort_time
              ? ` · Last sorted ${new Date(backendEvent.last_sort_time).toLocaleDateString()}`
              : ' · Not sorted yet'}
          </Text>
        </View>
      ) : null}
      <LinearGradient colors={['#12303A', '#1F6F78']} style={styles.sortHero}>
        <View style={styles.sortHeroTop}>
          <View style={styles.glowingOrb}>
            <WandSparkles size={34} color={colors.yellow} />
          </View>
          <View style={styles.localBadge}>
            <LockKeyhole size={13} color={colors.white} />
            <Text style={styles.localBadgeText}>100% local</Text>
          </View>
        </View>
        <Text style={styles.sortHeroTitle}>Your memories stay yours.</Text>
        <Text style={styles.sortHeroText}>
          Photos, models, embeddings, and people data stay on this device. Sorting resumes offline
          after the one-time model download. You can switch tabs or minimize QuackSort while the
          Android notification tracks the active task.
        </Text>
      </LinearGradient>

      <View style={styles.sortCard}>
        <View style={styles.sortCardHeader}>
          <View>
            <Text style={styles.cardEyebrow}>
              {backendEvent
                ? `${backendEvent.invite_code} · ${backendEvent.date || 'EVENT'}`
                : 'EVENT'}
            </Text>
            <Text style={styles.sortCardTitle}>
              {progress === 100
                ? 'Sort complete'
                : backendEvent?.pending_photo_count
                  ? `${backendEvent.pending_photo_count} new photos`
                  : 'All photos organized'}
            </Text>
          </View>
          <View style={styles.photoCountBadge}>
            <Images size={16} color={colors.teal} />
            <Text style={styles.photoCountText}>
              {importedPhotos || eventPhotoCount}
            </Text>
          </View>
        </View>

        {backendPhotos?.length ? (
          <View style={styles.sortSourceMosaic}>
            {backendPhotos.slice(0, 3).map((photo) => (
              <SmartImage
                key={photo.id}
                source={photo.local_thumbnail ?? { uri: absoluteApiUrl(photo.thumbnail_url) }}
                style={styles.sortSourceImage}
                resizeMode="cover"
              />
            ))}
          </View>
        ) : (
          <View style={styles.sortEmptyPhotos}>
            <ImagePlus size={27} color={colors.muted} />
            <Text style={styles.sortEmptyPhotosText}>Choose photos to begin</Text>
          </View>
        )}

        <View style={styles.progressHeader}>
          <Text style={styles.progressPhase}>{phase}</Text>
          <Text style={styles.progressPercent}>{progress}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress}%` }]} />
        </View>
        <View style={styles.sortChecklist}>
          <Text style={styles.checkRow}>
            <Check size={15} color={progress > 28 ? colors.teal : colors.line} /> Read{' '}
            {eventPhotoCount || importedPhotos || 0} photos
          </Text>
          <Text style={styles.checkRow}>
            <Check size={15} color={progress > 63 ? colors.teal : colors.line} /> Match enrolled faces
          </Text>
          <Text style={styles.checkRow}>
            <Check size={15} color={progress === 100 ? colors.teal : colors.line} /> Build albums by person
          </Text>
        </View>

        <Button
          variant="secondary"
          icon={ImagePlus}
          onPress={importFromGallery}
          disabled={running || downloadingResources}
        >
          Choose photos
        </Button>
        <View style={{ height: 10 }} />
        <Button
          icon={progress === 100 ? Check : WandSparkles}
          onPress={beginSort}
          disabled={running || downloadingResources || eventPhotoCount === 0}
        >
          {running
            ? cancelling
              ? 'Stopping sorting…'
              : paused
                ? 'Sorting paused'
                : 'Sorting locally…'
            : downloadingResources
              ? 'Installing model…'
              : !eventId && !resourcesReady
                ? eventPhotoCount === 0
                  ? 'Choose photos first'
                  : 'Download sorting model'
                : progress === 100
                  ? 'Run again'
                  : eventPhotoCount === 0
                    ? 'Choose photos first'
                  : 'Sort these photos'}
        </Button>
        {running && !eventId ? (
          <>
            <View style={{ height: 8 }} />
            <Button
              variant="secondary"
              icon={paused ? Play : Pause}
              onPress={togglePause}
              disabled={cancelling}
            >
              {paused ? 'Resume sorting' : 'Pause sorting'}
            </Button>
            <View style={{ height: 8 }} />
            <Button variant="quiet" icon={X} onPress={requestCancel} disabled={cancelling}>
              {cancelling ? 'Stopping safely…' : 'Cancel sorting'}
            </Button>
          </>
        ) : null}
        {error ? <Text style={styles.inlineError}>{error}</Text> : null}
      </View>

      <SectionTitle title="What happens next" />
      <View style={styles.processCard}>
        {[
          { icon: CircleUserRound, title: 'Personal galleries', text: 'Every enrolled person gets only their photos.' },
          { icon: HeartHandshake, title: 'Connections', text: 'See which guests appear together most often.' },
          { icon: FolderHeart, title: 'Group cards', text: 'Find everyone captured in the same frame.' },
        ].map(({ icon: Icon, title, text }, index) => (
          <View
            key={title}
            style={[styles.processRow, index < 2 && styles.rowBorder]}
          >
            <View style={styles.processIcon}>
              <Icon size={19} color={colors.teal} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.processTitle}>{title}</Text>
              <Text style={styles.processText}>{text}</Text>
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function PeopleScreen({
  openPerson,
  backendPeople,
  identitySuggestions,
  onResolveIdentity,
}: {
  openPerson: (person: Person) => void;
  backendPeople: Person[] | null;
  identitySuggestions: IdentitySuggestion[];
  onResolveIdentity: (
    suggestion: IdentitySuggestion,
    enrollmentId: string,
    decision: 'confirm' | 'reject',
  ) => void;
}) {
  const [query, setQuery] = useState('');
  const sourcePeople = backendPeople || [];
  const visiblePeople = useMemo(
    () => sourcePeople.filter((person) => person.name.toLowerCase().includes(query.toLowerCase())),
    [query, sourcePeople],
  );

  return (
    <ScrollView contentContainerStyle={styles.screenContent} showsVerticalScrollIndicator={false}>
      <Text style={styles.pageIntro}>Personal galleries from your active event.</Text>
      <View style={styles.searchBox}>
        <Search size={19} color={colors.muted} />
        <TextInput
          accessibilityLabel="Search people"
          placeholder="Find a person"
          placeholderTextColor={colors.muted}
          value={query}
          onChangeText={setQuery}
          style={styles.searchInput}
        />
        <ListFilter size={18} color={colors.muted} />
      </View>
      <View style={styles.filterRow}>
        <View style={[styles.filterChip, styles.filterChipActive]}>
          <Text style={styles.filterChipTextActive}>All people · {sourcePeople.length}</Text>
        </View>
        <View style={styles.filterChip}>
          <Text style={styles.filterChipText}>Most photos</Text>
        </View>
        <View style={styles.filterChip}>
          <Text style={styles.filterChipText}>Unshared</Text>
        </View>
      </View>

      {identitySuggestions.length ? (
        <>
          <SectionTitle
            title="Needs your confirmation"
            action={`${identitySuggestions.length} suggestion${identitySuggestions.length === 1 ? '' : 's'}`}
          />
          <View style={styles.processCard}>
            {identitySuggestions.map((suggestion, index) => (
              <View
                key={suggestion.clusterId}
                style={[styles.identityReviewRow, index > 0 && styles.rowBorder]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.processTitle}>
                    Is Quack group {suggestion.clusterId} one of these people?
                  </Text>
                  <Text style={styles.processText}>{suggestion.reason}</Text>
                  <View style={styles.identityCandidateRow}>
                    {suggestion.candidates.slice(0, 2).map((candidate) => (
                      <Button
                        key={candidate.enrollmentId}
                        variant="secondary"
                        onPress={() =>
                          onResolveIdentity(suggestion, candidate.enrollmentId, 'confirm')
                        }
                      >
                        {candidate.name}
                      </Button>
                    ))}
                    {suggestion.candidates[0] ? (
                      <Button
                        variant="quiet"
                        icon={X}
                        onPress={() =>
                          onResolveIdentity(
                            suggestion,
                            suggestion.candidates[0].enrollmentId,
                            'reject',
                          )
                        }
                      >
                        Not them
                      </Button>
                    ) : null}
                  </View>
                </View>
              </View>
            ))}
          </View>
        </>
      ) : null}

      <View style={styles.peopleGrid}>
        {visiblePeople.map((person) => (
          <Pressable
            key={person.id}
            accessibilityRole="button"
            onPress={() => {
              appTap();
              openPerson(person);
            }}
            style={({ pressed }) => [styles.personTile, pressed && styles.pressed]}
          >
            <Avatar person={person} size={58} />
            <Text style={styles.personName}>{person.name}</Text>
            <Text style={styles.personCount}>{person.photos} photos</Text>
            <View style={styles.personMatch}>
              <Sparkles size={11} color={colors.teal} />
              <Text style={styles.personMatchText}>
                {person.confidence}% {person.avatarUrl ? 'cohesion' : 'match'}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
      {visiblePeople.length === 0 ? (
        <View style={styles.emptyState}>
          <Search size={28} color={colors.muted} />
          <Text style={styles.emptyTitle}>No person found</Text>
          <Text style={styles.emptyText}>Import and sort photos to discover recurring people.</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

function AlbumsScreen({
  onCreate,
  backendAlbums,
  backendEvent,
  backendPhotos,
  onOpenGallery,
  onOpenAlbumOptions,
}: {
  onCreate: () => void;
  backendAlbums: ApiAlbum[] | null;
  backendEvent: ApiEvent | null;
  backendPhotos: ApiPhoto[] | null;
  onOpenGallery: (albumId?: string) => void;
  onOpenAlbumOptions: (albumId: string) => void;
}) {
  const rankedPhotos = useMemo(
    () =>
      [...(backendPhotos || [])].sort(
        (left, right) =>
          (right.raw_quality.total_score || 0) -
          (left.raw_quality.total_score || 0),
      ),
    [backendPhotos],
  );
  const bestPhoto = rankedPhotos[0];
  const displayedAlbums = backendAlbums
    ? backendAlbums.map((album, index) => ({
        id: album.id,
        name: album.name,
        photos: album.photo_count,
        kind: album.person_ids.length ? `${album.person_ids.length} people` : 'Quality collection',
        colors: albumPalettes[index % albumPalettes.length],
        coverUrl: album.cover_url ? absoluteApiUrl(album.cover_url) : undefined,
        score: Math.round((album.top_score || 0) * 100),
      }))
    : [];
  return (
    <ScrollView contentContainerStyle={styles.screenContent} showsVerticalScrollIndicator={false}>
      <View style={styles.albumIntroRow}>
        <Text style={[styles.pageIntro, { flex: 1 }]}>Meaningful collections, ready to keep or share.</Text>
        <Pressable
          style={styles.addRound}
          onPress={onCreate}
          accessibilityRole="button"
          accessibilityLabel="Create album"
        >
          <Plus size={21} color={colors.ink} />
        </Pressable>
      </View>
      <Pressable
        style={styles.featuredAlbum}
        onPress={() => onOpenGallery()}
        accessibilityRole="button"
        accessibilityLabel="Open all photos"
      >
        {bestPhoto ? (
          <SmartImage
            source={bestPhoto.local_thumbnail ?? { uri: absoluteApiUrl(bestPhoto.thumbnail_url) }}
            style={styles.featuredAlbumImage}
            resizeMode="cover"
          />
        ) : (
          <PhotoMosaic compact />
        )}
        <LinearGradient colors={['transparent', 'rgba(18,48,58,.92)']} style={styles.albumGradient}>
          <View style={styles.albumGradientContent}>
            <View>
              <Text style={styles.featuredAlbumTitle}>
                My photo library
              </Text>
              <Text style={styles.featuredAlbumMeta}>
                {bestPhoto
                  ? `Top quality · ${Math.round((bestPhoto.raw_quality.total_score || 0) * 100)} score`
                  : `${backendPhotos?.length || 0} photos · On this device`}
              </Text>
            </View>
            <View style={styles.whiteIconCircle}>
              <ChevronRight size={20} color={colors.ink} />
            </View>
          </View>
        </LinearGradient>
      </Pressable>

      {backendPhotos?.length ? (
        <>
          <SectionTitle title="Best-ranked photos" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.rankedPhotoStrip}
          >
            {rankedPhotos.slice(0, 12).map((photo, index) => (
              <Pressable
                key={photo.id}
                accessibilityRole="button"
                accessibilityLabel={`Top quality photo ${index + 1}`}
                onPress={() => onOpenGallery()}
                style={({ pressed }) => [styles.rankedPhotoTile, pressed && styles.pressed]}
              >
                <SmartImage
                  source={photo.local_thumbnail ?? { uri: absoluteApiUrl(photo.thumbnail_url) }}
                  style={styles.rankedPhotoImage}
                  resizeMode="cover"
                />
                <LinearGradient
                  colors={['transparent', 'rgba(18,48,58,.8)']}
                  style={styles.rankedPhotoShade}
                >
                  <View style={styles.rankedPhotoScore}>
                    <Sparkles size={11} color={colors.yellow} />
                    <Text style={styles.rankedPhotoScoreText}>
                      {Math.round((photo.raw_quality.total_score || 0) * 100)}
                    </Text>
                  </View>
                </LinearGradient>
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}

      <SectionTitle title="Your collections" action="New album" onAction={onCreate} />
      <View style={styles.albumGrid}>
        {displayedAlbums.map((album) => (
          <Pressable
            key={album.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${album.name} album`}
            style={({ pressed }) => [styles.albumTile, pressed && styles.pressed]}
            onPress={() => onOpenGallery(album.id)}
            onLongPress={() => onOpenAlbumOptions(album.id)}
          >
            <View style={styles.albumCover}>
              {'coverUrl' in album && album.coverUrl ? (
                <SmartImage
                  source={{ uri: album.coverUrl }}
                  style={styles.albumCoverImage}
                  resizeMode="cover"
                />
              ) : (
                <LinearGradient colors={album.colors} style={styles.albumCoverPlaceholder}>
                  <View style={styles.albumCoverPeople}>
                    <View style={styles.albumPersonOne} />
                    <View style={styles.albumPersonTwo} />
                  </View>
                </LinearGradient>
              )}
              <View style={styles.albumPhotoCount}>
                <Images size={12} color={colors.white} />
                <Text style={styles.albumPhotoCountText}>{album.photos}</Text>
              </View>
            </View>
            <Text style={styles.albumName}>{album.name}</Text>
            <Text style={styles.albumMeta}>
              {album.kind}
              {'score' in album && album.score ? ` · ${album.score} quality` : ''}
            </Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

function MoreScreen({
  openSheet,
  openScreen,
  profile,
}: {
  openSheet: (sheet: Sheet) => void;
  openScreen: (screen: Screen) => void;
  profile: { name: string; avatarUri?: string };
}) {
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [update, setUpdate] = useState<
    Awaited<ReturnType<typeof checkForAppUpdate>> | null
  >(null);
  const [updateError, setUpdateError] = useState('');
  const [showUpdate, setShowUpdate] = useState(false);

  const installUpdate = async (update: Awaited<ReturnType<typeof checkForAppUpdate>>) => {
    setUpdateProgress(0);
    setUpdateError('');
    try {
      await downloadAndInstallAppUpdate(update, setUpdateProgress);
    } catch (error) {
      setUpdateError(
        error instanceof Error ? error.message : 'Please try again later.',
      );
    } finally {
      setUpdateProgress(null);
    }
  };

  const checkForUpdates = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateError('');
    try {
      const nextUpdate = await checkForAppUpdate(packageInfo.version);
      setUpdate(nextUpdate);
      setShowUpdate(true);
    } catch (error) {
      setUpdateError(
        error instanceof Error ? error.message : 'Please try again later.',
      );
      setShowUpdate(true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const reportBug = () => {
    const params = new URLSearchParams({
      template: 'bug_report.yml',
      title: '[Bug]: ',
      app_version: packageInfo.version,
      channel: APP_VARIANT === 'lab' ? 'Lab' : 'Stable',
      android_version: Platform.OS === 'android' ? String(Platform.Version) : Platform.OS,
      labels: 'bug,device-report',
    });
    void Linking.openURL(
      `https://github.com/Crypto-mindhunter/quacksort-mobile/issues/new?${params.toString()}`,
    );
  };

  const tools: { title: string; subtitle: string; icon: LucideIcon; action: () => void }[] = [
    {
      title:
        updateProgress !== null
          ? `Downloading update… ${updateProgress}%`
          : checkingUpdate
            ? 'Checking for updates…'
            : 'Check for updates',
      subtitle:
        updateProgress !== null
          ? 'Android will open the installer when the download finishes'
          : `${APP_DISPLAY_NAME} ${packageInfo.version}${
              APP_VARIANT === 'lab' ? ` · Lab build ${CURRENT_BUILD_ID}` : ''
            }`,
      icon: Download,
      action: () => void checkForUpdates(),
    },
    {
      title: 'Device storage',
      subtitle: 'See and manage local space',
      icon: Archive,
      action: () => openSheet('storage'),
    },
    {
      title: 'Report a bug',
      subtitle: 'Open a GitHub issue with app diagnostics',
      icon: Bug,
      action: reportBug,
    },
    {
      title: 'Connections',
      subtitle: 'See who appears together',
      icon: HeartHandshake,
      action: () => openSheet('connections'),
    },
    {
      title: 'Group cards',
      subtitle: 'Find everyone in one frame',
      icon: GalleryHorizontalEnd,
      action: () => openSheet('groups'),
    },
  ];

  return (
    <ScrollView contentContainerStyle={styles.screenContent} showsVerticalScrollIndicator={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Edit profile"
        onPress={() => openSheet('profile')}
        style={({ pressed }) => [styles.profileHero, pressed && styles.pressed]}
      >
        <Avatar
          person={{
            initials:
              profile.name
                .split(' ')
                .map((part) => part[0])
                .join('')
                .slice(0, 2)
                .toUpperCase() || 'ME',
            color: '#1F6F78',
            avatarUrl: profile.avatarUri,
          }}
          size={64}
        />
        <View style={{ flex: 1 }}>
          <Text style={styles.profileName}>{profile.name}</Text>
          <Text style={styles.profileMeta}>Edit name and profile photo</Text>
        </View>
        <Settings2 size={21} color={colors.muted} />
      </Pressable>

      <SectionTitle title="Your tools" />
      <View style={styles.toolList}>
        {tools.map(({ title, subtitle, icon: Icon, action }, index) => (
          <Pressable
            key={title}
            accessibilityRole="button"
            onPress={() => {
              appTap();
              action();
            }}
            style={({ pressed }) => [
              styles.toolRow,
              index < tools.length - 1 && styles.rowBorder,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.toolIcon}>
              <Icon size={21} color={colors.teal} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.toolTitle}>{title}</Text>
              <Text style={styles.toolSubtitle}>{subtitle}</Text>
            </View>
            <ChevronRight size={19} color={colors.muted} />
          </Pressable>
        ))}
      </View>

      <Modal
        transparent
        visible={showUpdate}
        animationType="fade"
        onRequestClose={() => {
          if (updateProgress === null) setShowUpdate(false);
        }}
      >
        <SheetShell
          title={
            update?.available
              ? 'A new update is ready'
              : update
                ? 'You’re up to date'
                : 'Check for updates'
          }
          subtitle={
            APP_VARIANT === 'lab'
              ? 'QuackSort Lab beta channel'
              : 'Stable QuackSort channel'
          }
          onClose={() => {
            if (updateProgress === null) setShowUpdate(false);
          }}
        >
          <View style={styles.updateHero}>
            <View
              style={[
                styles.updateChannelBadge,
                APP_VARIANT === 'lab' && styles.updateBetaBadge,
              ]}
            >
              <Text style={styles.updateChannelBadgeText}>
                {APP_VARIANT === 'lab' ? 'BETA · EXPERIMENTAL' : 'STABLE'}
              </Text>
            </View>
            <Text style={styles.updateVersion}>
              {update?.latestVersion || packageInfo.version}
              {APP_VARIANT === 'lab'
                ? ` · b${update?.latestBuildId || CURRENT_BUILD_ID}`
                : ''}
            </Text>
            <Text style={styles.updateCurrentVersion}>
              Installed: {packageInfo.version}
              {APP_VARIANT === 'lab' ? ` · b${CURRENT_BUILD_ID}` : ''}
            </Text>
            {update?.publishedAt ? (
              <Text style={styles.updateCurrentVersion}>
                Published {new Date(update.publishedAt).toLocaleDateString()}
              </Text>
            ) : null}
          </View>

          {update ? (
            <>
              <SectionTitle
                title={update.available ? 'What’s new' : 'Latest release notes'}
              />
              <View style={styles.updateNotesCard}>
                <Text style={styles.updateNotes}>{update.releaseNotes}</Text>
              </View>
              <View style={styles.updateNotice}>
                <ShieldCheck size={18} color={colors.tealDark} />
                <Text style={styles.updateNoticeText}>
                  Photos remain on this device. The APK is SHA-256 verified before
                  Android opens its final install confirmation.
                </Text>
              </View>
              {APP_VARIANT === 'lab' ? (
                <Text style={styles.updateDisclaimer}>
                  Lab is a beta testing app. Features can change, regress, or
                  require reinstalling. Keep the stable QuackSort build for your
                  preferred release.
                </Text>
              ) : null}
              <Text style={styles.updateDisclaimer}>
                InsightFace buffalo_l is downloaded separately for
                non-commercial research/demo use. Review its model license before
                commercial use.
              </Text>
            </>
          ) : null}

          {updateError ? <Text style={styles.inlineError}>{updateError}</Text> : null}

          {update?.available ? (
            <>
              {updateProgress !== null ? (
                <View style={styles.updateDownload}>
                  <View style={styles.progressHeader}>
                    <Text style={styles.progressPhase}>Downloading and verifying</Text>
                    <Text style={styles.progressPercent}>{updateProgress}%</Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${updateProgress}%` },
                      ]}
                    />
                  </View>
                </View>
              ) : null}
              <Button
                icon={Download}
                onPress={() => void installUpdate(update)}
                disabled={updateProgress !== null}
              >
                {updateProgress !== null
                  ? 'Downloading…'
                  : `Download update · ${Math.max(
                      1,
                      Math.round(update.apkSize / 1024 / 1024),
                    )} MB`}
              </Button>
              <View style={{ height: 8 }} />
              <Button
                variant="quiet"
                onPress={() => void Linking.openURL(update.releaseUrl)}
                disabled={updateProgress !== null}
              >
                View GitHub release
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              onPress={() => {
                setShowUpdate(false);
                setUpdate(null);
              }}
            >
              Done
            </Button>
          )}

          {!update && updateError ? (
            <Button
              variant="quiet"
              onPress={() =>
                void Linking.openURL(
                  'https://github.com/Crypto-mindhunter/quacksort-mobile/releases',
                )
              }
            >
              Open releases in browser
            </Button>
          ) : null}
        </SheetShell>
      </Modal>

    </ScrollView>
  );
}

function BottomNavItem({
  active,
  label,
  icon: Icon,
  onPress,
}: {
  active: boolean;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
}) {
  const scale = useRef(new Animated.Value(active ? 1.04 : 1)).current;
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    if (reduceMotion) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, {
      toValue: active ? 1.04 : 1,
      damping: 16,
      stiffness: 220,
      useNativeDriver: nativeAnimations,
    }).start();
  }, [active, reduceMotion, scale]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPressIn={() => {
        if (reduceMotion) return;
        Animated.spring(scale, {
          toValue: 0.92,
          damping: 15,
          stiffness: 320,
          useNativeDriver: nativeAnimations,
        }).start();
      }}
      onPressOut={() => {
        if (reduceMotion) return;
        Animated.spring(scale, {
          toValue: active ? 1.04 : 1,
          damping: 16,
          stiffness: 220,
          useNativeDriver: nativeAnimations,
        }).start();
      }}
      onPress={onPress}
      style={styles.navItem}
      android_ripple={{
        color: 'rgba(18,48,58,.10)',
        borderless: true,
        radius: 34,
        foreground: true,
      }}
    >
      <Animated.View style={[styles.navItemContent, { transform: [{ scale }] }]}>
        <View style={[styles.navIcon, active && styles.navIconActive]}>
          <Icon
            size={22}
            color={active ? colors.tealDark : colors.muted}
            strokeWidth={active ? 2.8 : 2}
          />
        </View>
        <Text style={[styles.navLabel, active && styles.navLabelActive]}>{label}</Text>
        <View style={[styles.activeNavDot, !active && styles.activeNavDotHidden]} />
      </Animated.View>
    </Pressable>
  );
}

function BottomNav({
  current,
  onChange,
}: {
  current: Screen;
  onChange: (screen: Screen) => void;
}) {
  const insets = useSafeAreaInsets();
  const items: { screen: Screen; label: string; icon: LucideIcon }[] = [
    { screen: 'home', label: 'Home', icon: Home },
    { screen: 'sort', label: 'Sort', icon: WandSparkles },
    { screen: 'people', label: 'People', icon: Users },
    { screen: 'albums', label: 'Albums', icon: Images },
    { screen: 'more', label: 'More', icon: MoreHorizontal },
  ];

  return (
    <View style={[styles.bottomNavWrap, { paddingBottom: Math.max(8, insets.bottom + 6) }]}>
      <View style={styles.bottomNav}>
        {items.map(({ screen, label, icon }) => (
          <BottomNavItem
            key={screen}
            active={screen === current}
            label={label}
            icon={icon}
            onPress={() => onChange(screen)}
          />
        ))}
      </View>
    </View>
  );
}

function SheetShell({
  title,
  subtitle,
  onClose,
  children,
  fullHeight = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  fullHeight?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const translateY = useRef(new Animated.Value(56)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      translateY.setValue(0);
      opacity.setValue(1);
      return;
    }
    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        damping: 22,
        stiffness: 220,
        useNativeDriver: nativeAnimations,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: nativeAnimations,
      }),
    ]).start();
  }, [opacity, reduceMotion, translateY]);

  return (
    <View style={styles.modalRoot}>
      <Pressable
        accessibilityLabel="Close sheet"
        accessibilityRole="button"
        style={styles.modalBackdrop}
        onPress={onClose}
      />
      <Animated.View
        style={[
          styles.sheetAnimated,
          fullHeight && styles.sheetAnimatedFull,
          { opacity, transform: [{ translateY }] },
        ]}
      >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.sheet, { paddingBottom: Math.max(18, insets.bottom + 12) }]}
      >
        <View style={styles.sheetHandle} />
        <View style={styles.sheetHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sheetTitle}>{title}</Text>
            {subtitle ? <Text style={styles.sheetSubtitle}>{subtitle}</Text> : null}
          </View>
          <IconButton icon={X} label="Close" onPress={onClose} />
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.sheetScrollContent}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
      </Animated.View>
    </View>
  );
}

function Field({
  label,
  placeholder,
  keyboardType,
  multiline = false,
  secureTextEntry = false,
  value,
  onChangeText,
}: {
  label: string;
  placeholder: string;
  keyboardType?: 'email-address' | 'number-pad' | 'default';
  multiline?: boolean;
  secureTextEntry?: boolean;
  value?: string;
  onChangeText?: (value: string) => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={keyboardType}
        multiline={multiline}
        secureTextEntry={secureTextEntry}
        value={value}
        onChangeText={onChangeText}
        style={[styles.fieldInput, multiline && styles.fieldInputMultiline]}
      />
    </View>
  );
}

function AppSheet({
  sheet,
  person,
  onClose,
  onSuccess,
  onOpen,
  onCreateEvent,
  onCreateAlbum,
  onJoinEvent,
  personPhotos,
  onOpenPersonGallery,
  backendEvent,
  galleryTitle,
  galleryPhotos,
  favoritePhotoIds,
  onToggleFavorite,
  onDeletePhoto,
  onRenamePerson,
  onDeletePerson,
  onUpdatePersonAvatar,
  onMergePerson,
  onSplitPerson,
  availablePeople,
  profile,
  onSaveProfile,
  selectedPhotoIds,
  localAlbums,
  selectedAlbum,
  onAddSelectedToAlbum,
  onRenameAlbum,
  onDeleteAlbum,
  onUpdateAlbumPhotos,
  storageUsage,
  onClearTemporary,
  onClearAll,
  connectionGraph,
  onOpenConnection,
  connectionPhotos,
}: {
  sheet: Sheet;
  person: Person | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onOpen: (sheet: Sheet) => void;
  onCreateEvent: (name: string, date: string) => Promise<void>;
  onCreateAlbum: (
    name: string,
    description: string,
    mode: AlbumCreationMode,
    semanticPrompt: string,
    onProgress: (percent: number, phase: string) => void,
  ) => Promise<void>;
  onJoinEvent: (eventCode: string) => Promise<void>;
  personPhotos: ApiPhoto[];
  onOpenPersonGallery: () => void;
  backendEvent: ApiEvent | null;
  galleryTitle: string;
  galleryPhotos: ApiPhoto[];
  favoritePhotoIds: string[];
  onToggleFavorite: (photoId: string) => Promise<void>;
  onDeletePhoto: (photo: ApiPhoto) => Promise<void>;
  onRenamePerson: (person: Person, name: string) => void;
  onDeletePerson: (person: Person) => void;
  onUpdatePersonAvatar: (person: Person) => Promise<void>;
  onMergePerson: (person: Person, target: Person) => void;
  onSplitPerson: (person: Person, photoIds: string[]) => void;
  availablePeople: Person[];
  profile: { name: string; avatarUri?: string };
  onSaveProfile: (name: string, avatarUri?: string) => void;
  selectedPhotoIds: string[];
  localAlbums: ApiAlbum[];
  selectedAlbum: ApiAlbum | null;
  onAddSelectedToAlbum: (albumId: string) => void;
  onRenameAlbum: (album: ApiAlbum, name: string) => void;
  onDeleteAlbum: (album: ApiAlbum) => void;
  onUpdateAlbumPhotos: (album: ApiAlbum, photoIds: string[]) => void;
  storageUsage: LocalStorageUsage;
  onClearTemporary: () => void;
  onClearAll: () => void;
  connectionGraph: ConnectionGraph;
  onOpenConnection: (photoIds: string[], title: string) => void;
  connectionPhotos: ApiPhoto[];
}) {
  const [eventName, setEventName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventCode, setEventCode] = useState('');
  const [albumName, setAlbumName] = useState('');
  const [albumDescription, setAlbumDescription] = useState('');
  const [albumPrompt, setAlbumPrompt] = useState('');
  const [albumProgress, setAlbumProgress] = useState<number | null>(null);
  const [albumProgressPhase, setAlbumProgressPhase] = useState('');
  const [albumError, setAlbumError] = useState('');
  const [albumMode, setAlbumMode] = useState<AlbumCreationMode>(
    selectedPhotoIds.length ? 'selected' : 'best',
  );
  useEffect(() => {
    if (sheet === 'createAlbum') {
      setAlbumMode(selectedPhotoIds.length ? 'selected' : 'best');
    }
  }, [sheet, selectedPhotoIds.length]);
  const [submitting, setSubmitting] = useState(false);
  const [selectedGalleryPhoto, setSelectedGalleryPhoto] = useState<ApiPhoto | null>(null);
  const [personName, setPersonName] = useState('');
  const [splitSelection, setSplitSelection] = useState<string[]>([]);
  const [personCorrection, setPersonCorrection] = useState<'merge' | 'split' | null>(null);
  const [personEdit, setPersonEdit] = useState<'rename' | 'actions' | null>(null);
  const [profileName, setProfileName] = useState(profile.name);
  const [albumNameEdit, setAlbumNameEdit] = useState('');
  const [albumPhotoIds, setAlbumPhotoIds] = useState<string[]>([]);
  const [selectedConnectionIds, setSelectedConnectionIds] = useState<number[]>([]);
  const [connectionMode, setConnectionMode] = useState<'all' | 'any'>('all');

  useEffect(() => {
    if (sheet !== 'gallery') {
      setSelectedGalleryPhoto(null);
      return;
    }
    setSelectedGalleryPhoto(galleryPhotos.length === 1 ? galleryPhotos[0] : null);
  }, [sheet, galleryPhotos]);

  useEffect(() => {
    setPersonName(person?.name || '');
    setSplitSelection([]);
    setPersonCorrection(null);
    setPersonEdit(null);
  }, [person?.id]);

  useEffect(() => {
    setProfileName(profile.name);
  }, [profile.name, sheet]);

  useEffect(() => {
    setAlbumNameEdit(selectedAlbum?.name || '');
    setAlbumPhotoIds(selectedAlbum?.photo_ids || []);
  }, [selectedAlbum?.id, sheet]);

  if (!sheet) return null;

  const submit = (message: string) => onSuccess(message);

  let content: ReactNode = null;
  let title = '';
  let subtitle: string | undefined;

  if (sheet === 'events') {
    title = 'Current local gallery';
    subtitle = 'This build keeps one private gallery on this device.';
    content = (
      <View>
        <View style={styles.selectedEvent}>
          <PhotoMosaic compact />
          <View style={styles.selectedEventInfo}>
            <Text style={styles.selectedEventTitle}>My device gallery</Text>
            <Text style={styles.selectedEventMeta}>Private local storage</Text>
            <View style={styles.selectedPill}>
              <Check size={12} color={colors.tealDark} />
              <Text style={styles.selectedPillText}>Active event</Text>
            </View>
          </View>
        </View>
        <Button icon={Images} onPress={onClose}>
          Continue with this gallery
        </Button>
      </View>
    );
  }

  if (sheet === 'createEvent') {
    title = 'Create an event';
    subtitle = 'A private space for one celebration.';
    content = (
      <View>
        <Field
          label="Event name"
          placeholder="e.g. Family trip"
          value={eventName}
          onChangeText={setEventName}
        />
        <View style={styles.fieldRow}>
          <View style={{ flex: 1 }}>
            <Field
              label="Date"
              placeholder="DD/MM/YYYY"
              value={eventDate}
              onChangeText={setEventDate}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Invite code" placeholder="Auto-generated" />
          </View>
        </View>
        <Pressable style={styles.uploadBox}>
          <ImagePlus size={28} color={colors.teal} />
          <Text style={styles.uploadTitle}>Choose photo folder</Text>
          <Text style={styles.uploadText}>Photos stay on this device</Text>
        </Pressable>
        <Button
          onPress={async () => {
            if (!eventName.trim()) return;
            setSubmitting(true);
            try {
              await onCreateEvent(eventName, eventDate);
              setEventName('');
              setEventDate('');
            } finally {
              setSubmitting(false);
            }
          }}
          disabled={submitting}
        >
          {submitting ? 'Creating…' : 'Create event'}
        </Button>
      </View>
    );
  }

  if (sheet === 'join') {
    title = 'Receive photos';
    subtitle = 'Enter the event code from QuackSort Desktop to receive and sync the collection.';
    content = (
      <View>
        <View style={styles.codeIcon}>
          <QrCode size={30} color={colors.tealDark} />
        </View>
        <Field
          label="Event code"
          placeholder="ACCURACY"
          value={eventCode}
          onChangeText={(value) => setEventCode(value.toUpperCase())}
        />
        <Button
          icon={Link2}
          disabled={submitting}
          onPress={async () => {
            if (!eventCode.trim()) return;
            setSubmitting(true);
            try {
              await onJoinEvent(eventCode.trim());
              setEventCode('');
            } finally {
              setSubmitting(false);
            }
          }}
        >
          {submitting ? 'Syncing…' : 'Connect & sync'}
        </Button>
      </View>
    );
  }

  if (sheet === 'enroll') {
    title = 'Enroll a person';
    subtitle = 'A clear selfie helps QuackSort find the right photos.';
    content = (
      <View>
        <View style={styles.selfieRow}>
          <View style={styles.selfiePreview}>
            <CircleUserRound size={34} color={colors.teal} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.selfieTitle}>Add a face photo</Text>
            <Text style={styles.selfieText}>Use a front-facing photo in good light.</Text>
          </View>
        </View>
        <View style={styles.uploadChoices}>
          <Button variant="secondary" icon={Camera} onPress={() => {}}>
            Camera
          </Button>
          <Button variant="secondary" icon={Upload} onPress={() => {}}>
            Gallery
          </Button>
        </View>
        <View style={styles.fieldRow}>
          <View style={{ flex: 1 }}>
            <Field label="First name" placeholder="First name" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Last name" placeholder="Last name" />
          </View>
        </View>
        <Field label="Email (optional)" placeholder="maya@example.com" keyboardType="email-address" />
        <Button icon={UserPlus} onPress={() => submit('Enrollment workflow is ready for the sorting pipeline')}>
          Add to event
        </Button>
      </View>
    );
  }

  if (sheet === 'person' && person) {
    title = person.name;
    subtitle = `${person.photos} photos · ${person.confidence}% cohesion`;
    content = (
      <View>
        <View style={styles.personSheetTop}>
          <Avatar person={person} size={82} />
          <View style={{ flex: 1 }}>
            <Text style={styles.personSheetLabel}>{person.name}</Text>
            <Text style={styles.personSheetText}>
              {person.photos} photos · {person.confidence}% cohesion
            </Text>
            <View style={styles.personTopActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPersonEdit('rename')}
                style={styles.personTopAction}
              >
                <UserPlus size={16} color={colors.tealDark} />
                <Text style={styles.personTopActionText}>Rename</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void onUpdatePersonAvatar(person)}
                style={styles.personTopAction}
              >
                <Images size={16} color={colors.tealDark} />
                <Text style={styles.personTopActionText}>Photo</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPersonEdit('actions')}
                style={styles.personTopAction}
              >
                <MoreHorizontal size={16} color={colors.tealDark} />
                <Text style={styles.personTopActionText}>More</Text>
              </Pressable>
            </View>
          </View>
        </View>
        {personEdit === 'rename' ? (
          <View style={styles.personActionPanel}>
            <Field
              label="Person name"
              placeholder="Enter a name"
              value={personName}
              onChangeText={setPersonName}
            />
            <View style={styles.personActionButtons}>
              <Button
                icon={Check}
                disabled={!personName.trim() || personName.trim() === person.name}
                onPress={() => {
                  onRenamePerson(person, personName.trim());
                  setPersonEdit(null);
                }}
              >
                Save
              </Button>
              <Button variant="quiet" onPress={() => setPersonEdit(null)}>
                Cancel
              </Button>
            </View>
          </View>
        ) : null}
        {personEdit === 'actions' ? (
          <View style={styles.personActionPanel}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setPersonEdit(null);
                setPersonCorrection('merge');
              }}
              style={styles.optionRow}
            >
              <View style={styles.optionIcon}>
                <Users size={18} color={colors.teal} />
              </View>
              <Text style={[styles.optionTitle, { flex: 1 }]}>Merge with another person</Text>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setPersonEdit(null);
                setPersonCorrection('split');
                setSplitSelection([]);
              }}
              style={styles.optionRow}
            >
              <View style={styles.optionIcon}>
                <ImagePlus size={18} color={colors.teal} />
              </View>
              <Text style={[styles.optionTitle, { flex: 1 }]}>Split selected photos</Text>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpen('share')}
              style={styles.optionRow}
            >
              <View style={styles.optionIcon}>
                <Share2 size={18} color={colors.teal} />
              </View>
              <Text style={[styles.optionTitle, { flex: 1 }]}>Sharing options</Text>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                Alert.alert(
                  `Delete ${person.name}?`,
                  'This removes the person group and name. Your photos remain in the gallery.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete person',
                      style: 'destructive',
                      onPress: () => onDeletePerson(person),
                    },
                  ],
                )
              }
              style={styles.optionRow}
            >
              <View style={[styles.optionIcon, styles.personDangerIcon]}>
                <X size={18} color="#9C3C32" />
              </View>
              <Text style={[styles.optionTitle, styles.personDangerText, { flex: 1 }]}>
                Delete person
              </Text>
              <ChevronRight size={18} color="#9C3C32" />
            </Pressable>
          </View>
        ) : null}
        {personCorrection === 'split' ? (
          <View style={styles.personSelectionBar}>
            <Text style={styles.personSelectionText}>
              Select photos to move
              {splitSelection.length ? ` · ${splitSelection.length} selected` : ''}
            </Text>
            <Button
              disabled={!splitSelection.length}
              icon={Check}
              onPress={() => {
                onSplitPerson(person, splitSelection);
                setPersonCorrection(null);
              }}
            >
              Move selected
            </Button>
          </View>
        ) : null}
        {personCorrection === 'merge' ? (
          <View style={styles.correctionPanel}>
            <View style={styles.personCorrectionHeader}>
              <Text style={styles.optionTitle}>Merge into another person</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPersonCorrection(null)}
              >
                <X size={18} color={colors.muted} />
              </Pressable>
            </View>
            {availablePeople
              .filter((candidate) => candidate.id !== person.id)
              .map((candidate) => (
                <Pressable
                  key={candidate.id}
                  accessibilityRole="button"
                  onPress={() => onMergePerson(person, candidate)}
                  style={styles.optionRow}
                >
                  <Avatar person={candidate} size={36} />
                  <Text style={[styles.optionTitle, { flex: 1 }]}>
                    {candidate.name}
                  </Text>
                  <ChevronRight size={18} color={colors.muted} />
                </Pressable>
              ))}
          </View>
        ) : null}
        {personPhotos.length ? (
          <VirtualPhotoGrid
            photos={personPhotos}
            compact
            selectedIds={splitSelection}
            onOpen={(photo) => {
              if (personCorrection === 'split') {
                setSplitSelection((current) =>
                  current.includes(photo.id)
                    ? current.filter((id) => id !== photo.id)
                    : [...current, photo.id],
                );
              } else {
                onOpenPersonGallery();
              }
            }}
          />
        ) : (
          <View style={styles.personPhotosLoading}>
            <Images size={28} color={colors.muted} />
            <Text style={styles.personPhotosLoadingText}>No photos matched this person yet.</Text>
          </View>
        )}
      </View>
    );
  }

  if (sheet === 'groups') {
    title = 'Group cards';
    subtitle = 'Collections of everyone found in the same frame.';
    content = (
      <View>
        {connectionGraph.groups.length ? (
          connectionGraph.groups.map((group) => (
            <Pressable
              key={group.id}
              accessibilityRole="button"
              onPress={() =>
                onOpenConnection(
                  group.photoIds,
                  group.people.map((item) => item.name).join(', '),
                )
              }
              style={({ pressed }) => [
                styles.groupCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.groupAvatars}>
                {group.people.slice(0, 5).map((groupPerson, index) => (
                  <View key={groupPerson.id} style={{ marginLeft: index ? -10 : 0 }}>
                    <Avatar person={groupPerson} size={34} />
                  </View>
                ))}
              </View>
              <View style={styles.groupCardInfo}>
                <Text style={styles.groupCardTitle}>
                  {group.people.map((item) => item.name).join(' + ')}
                </Text>
                <Text style={styles.groupCardMeta}>
                  {group.photoCount} shared photo{group.photoCount === 1 ? '' : 's'}
                </Text>
              </View>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
          ))
        ) : (
          <View style={styles.emptyState}>
            <HeartHandshake size={28} color={colors.muted} />
            <Text style={styles.emptyTitle}>No groups yet</Text>
            <Text style={styles.emptyText}>Import and sort photos to discover groups.</Text>
          </View>
        )}
      </View>
    );
  }

  if (sheet === 'connections') {
    const selectedPhotos = connectionPhotos.filter((photo) => {
      if (!selectedConnectionIds.length) return false;
      return connectionMode === 'all'
        ? selectedConnectionIds.every((id) => photo.person_ids.includes(id))
        : selectedConnectionIds.some((id) => photo.person_ids.includes(id));
    });
    const localSelectablePeople = availablePeople
      .filter((person) => person.id.startsWith('local-'))
      .sort((left, right) => right.photos - left.photos);
    title = 'Connections';
    subtitle = selectedConnectionIds.length
      ? `${selectedPhotos.length} photos match your selection`
      : `${connectionGraph.connectedPeople} people · ${connectionGraph.edges.length} relationships`;
    content = (
      <View>
        <SectionTitle title="Choose people" action="Tap any number" />
        <View style={styles.connectionPicker}>
          {localSelectablePeople.map((candidate) => {
            const personId = Number(candidate.id.replace('local-', ''));
            const selected = selectedConnectionIds.includes(personId);
            return (
              <Pressable
                key={candidate.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() =>
                  setSelectedConnectionIds((current) =>
                    current.includes(personId)
                      ? current.filter((id) => id !== personId)
                      : [...current, personId],
                  )
                }
                style={[
                  styles.connectionPersonChip,
                  selected && styles.connectionPersonChipActive,
                ]}
              >
                <Avatar person={candidate} size={34} />
                <Text
                  style={[
                    styles.connectionPersonName,
                    selected && styles.connectionPersonNameActive,
                  ]}
                >
                  {candidate.name}
                </Text>
                {selected ? (
                  <View style={styles.connectionPersonCheck}>
                    <Check size={11} color={colors.white} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        {selectedConnectionIds.length ? (
          <>
            <View style={styles.connectionModeRow}>
              <Button
                variant={connectionMode === 'all' ? 'primary' : 'secondary'}
                onPress={() => setConnectionMode('all')}
              >
                All selected
              </Button>
              <Button
                variant={connectionMode === 'any' ? 'primary' : 'secondary'}
                onPress={() => setConnectionMode('any')}
              >
                Any selected
              </Button>
            </View>
            <Button
              icon={Images}
              onPress={() =>
                onOpenConnection(
                  selectedPhotos.map((photo) => photo.id),
                  selectedConnectionIds
                    .map(
                      (id) =>
                        localSelectablePeople.find(
                          (person) => person.id === `local-${id}`,
                        )?.name,
                    )
                    .filter(Boolean)
                    .join(' + '),
                )
              }
              disabled={!selectedPhotos.length}
            >
              View {selectedPhotos.length} matching photo
              {selectedPhotos.length === 1 ? '' : 's'}
            </Button>
            <View style={{ height: 18 }} />
          </>
        ) : null}
        <SectionTitle title="Strongest connections" />
        {connectionGraph.edges.length ? (
          connectionGraph.edges.map((edge) => (
            <Pressable
              key={edge.id}
              accessibilityRole="button"
              onPress={() =>
                onOpenConnection(
                  edge.photoIds,
                  `${edge.from.name} + ${edge.to.name}`,
                )
              }
              style={({ pressed }) => [
                styles.connectionRow,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.connectionAvatars}>
                <Avatar person={edge.from} size={42} />
                <View style={{ marginLeft: -10 }}>
                  <Avatar person={edge.to} size={42} />
                </View>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.optionTitle}>
                  {edge.from.name} + {edge.to.name}
                </Text>
                <Text style={styles.optionSubtitle}>
                  {edge.weight} shared photo{edge.weight === 1 ? '' : 's'}
                  {edge.repeated ? ' · recurring connection' : ' · first seen together'}
                </Text>
                <View style={styles.connectionStrength}>
                  <View
                    style={[
                      styles.connectionStrengthFill,
                      {
                        width: `${Math.max(
                          12,
                          (edge.weight /
                            Math.max(1, connectionGraph.strongestWeight)) *
                            100,
                        )}%`,
                      },
                    ]}
                  />
                </View>
              </View>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
          ))
        ) : (
          <View style={styles.emptyState}>
            <HeartHandshake size={28} color={colors.muted} />
            <Text style={styles.emptyTitle}>No connections yet</Text>
            <Text style={styles.emptyText}>
              Connections appear when two or more people are found in the same
              photo.
            </Text>
          </View>
        )}
      </View>
    );
  }

  if (sheet === 'notifications') {
    title = 'Notifications';
    subtitle = 'The latest from your active event.';
    content = (
      <View style={styles.notificationList}>
        {backendEvent ? (
          <>
            <View style={styles.notificationRow}>
              <View style={[styles.activityIcon, { backgroundColor: colors.yellowSoft }]}>
                <Sparkles size={18} color={colors.tealDark} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.activityTitle}>
                  {backendEvent.sorted_photo_count}/{backendEvent.photo_count} photos sorted
                </Text>
                <Text style={styles.activityMeta}>
                  Event {backendEvent.invite_code} · {backendEvent.people_count} people found
                </Text>
              </View>
              <Text style={styles.activityTime}>Latest</Text>
            </View>
            <View style={[styles.notificationRow, styles.rowBorder]}>
              <View style={[styles.activityIcon, { backgroundColor: colors.tealSoft }]}>
                <CircleUserRound size={18} color={colors.tealDark} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.activityTitle}>{backendEvent.face_count} faces detected</Text>
                <Text style={styles.activityMeta}>Ambiguous faces remain anonymous</Text>
              </View>
              <Text style={styles.activityTime}>Sorted</Text>
            </View>
          </>
        ) : null}
        <View style={styles.notificationEmpty}>
          <Check size={17} color={colors.teal} />
          <Text style={styles.notificationEmptyText}>You’re all caught up.</Text>
        </View>
      </View>
    );
  }

  if (sheet === 'gallery') {
    title = selectedGalleryPhoto ? selectedGalleryPhoto.original_name : galleryTitle;
    subtitle = selectedGalleryPhoto
      ? `${selectedGalleryPhoto.face_count} faces · Quality ${Math.round((selectedGalleryPhoto.raw_quality.total_score || 0) * 100)}`
      : `${galleryPhotos.length} photos ranked by the QuackSort quality score.`;
    content = (
      <View>
        {selectedGalleryPhoto ? (
          <View>
            <SmartImage
              source={
                selectedGalleryPhoto.local_thumbnail ??
                { uri: absoluteApiUrl(selectedGalleryPhoto.source_url || selectedGalleryPhoto.thumbnail_url) }
              }
              style={styles.galleryHeroImage}
              resizeMode="contain"
            />
            <Button
              variant="secondary"
              icon={ArrowLeft}
              onPress={
                galleryPhotos.length === 1
                  ? onClose
                  : () => setSelectedGalleryPhoto(null)
              }
            >
              {galleryPhotos.length === 1 ? 'Close photo' : 'Back to all photos'}
            </Button>
            <View style={{ height: 10 }} />
            <Button
              icon={favoritePhotoIds.includes(selectedGalleryPhoto.id) ? Check : HeartHandshake}
              onPress={() => void onToggleFavorite(selectedGalleryPhoto.id)}
            >
              {favoritePhotoIds.includes(selectedGalleryPhoto.id)
                ? 'Saved to favorites'
                : 'Add to favorites'}
            </Button>
            {selectedGalleryPhoto.id.startsWith('device-') ? (
              <>
                <View style={{ height: 10 }} />
                <Button
                  variant="quiet"
                  icon={X}
                  onPress={() => {
                    void onDeletePhoto(selectedGalleryPhoto);
                  }}
                >
                  Remove from device gallery
                </Button>
              </>
            ) : null}
          </View>
        ) : (
          <VirtualPhotoGrid
            photos={galleryPhotos}
            onOpen={setSelectedGalleryPhoto}
          />
        )}
        {!galleryPhotos.length ? (
          <View style={styles.emptyState}>
            <Images size={28} color={colors.muted} />
            <Text style={styles.emptyTitle}>No photos in this album yet</Text>
            <Text style={styles.emptyText}>Create another collection with broader quality filters.</Text>
          </View>
        ) : null}
      </View>
    );
  }

  if (sheet === 'privacy') {
    title = 'The QuackSort promise';
    subtitle = 'Your memories stay on your device unless you deliberately share them.';
    content = (
      <View>
        <LinearGradient colors={['#12303A', '#1F6F78']} style={styles.privacyBrandCard}>
          <View style={styles.privacyBrandDuck}>
            <Image source={brandDuck} style={styles.privacyBrandDuckImage} resizeMode="contain" />
          </View>
          <Text style={styles.privacyBrandTitle}>Your photos. Your rules.</Text>
          <Text style={styles.privacyBrandText}>
            QuackSort sorts locally, keeps original identities private, and never uploads a
            photo just to organize it.
          </Text>
        </LinearGradient>
        {[
          { icon: LockKeyhole, title: 'Local by default', text: 'Sorting and generated data stay inside this event workspace.' },
          { icon: UserPlus, title: 'Identity is deliberate', text: 'Names only appear after an enrollment match; ambiguous faces remain anonymous.' },
          { icon: Share2, title: 'Sharing is a choice', text: 'A private link or export includes only the selection you choose.' },
        ].map(({ icon: Icon, title: promiseTitle, text }) => (
          <View key={promiseTitle} style={styles.privacyPromise}>
            <View style={styles.privacyPromiseIcon}>
              <Icon size={20} color={colors.teal} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.privacyPromiseTitle}>{promiseTitle}</Text>
              <Text style={styles.privacyPromiseText}>{text}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  }

  if (sheet === 'createAlbum') {
    title = 'Create an album';
    subtitle = selectedPhotoIds.length
      ? `${selectedPhotoIds.length} selected photos are ready for a collection.`
      : 'Let QuackSort pick the strongest photos, or keep the complete library together.';
    content = (
      <View>
        <View style={styles.albumPreview}>
          <PhotoMosaic compact />
          <View style={styles.albumPreviewBadge}>
            <Images size={14} color={colors.white} />
            <Text style={styles.albumPreviewBadgeText}>
              {albumMode === 'best'
                ? 'Automatic quality selection'
                : albumMode === 'semantic'
                  ? 'Search by scene or activity'
                : albumMode === 'favorites'
                  ? 'Your favorites'
                  : albumMode === 'selected'
                    ? `${selectedPhotoIds.length} selected`
                    : 'All photos'}
            </Text>
          </View>
        </View>
        <View style={styles.albumModeList}>
          {([
            {
              mode: 'best',
              title: 'Best moments',
              text: 'Use mobile face, exposure, and clarity scores to choose the strongest photos.',
            },
            {
              mode: 'semantic',
              title: 'Describe an album',
              text: 'For example “beach sunset,” “wedding ceremony,” or “friends dancing.”',
            },
            {
              mode: 'favorites',
              title: 'Favorites',
              text: 'Collect every photo you have hearted.',
            },
            {
              mode: 'selected',
              title: 'Selected photos',
              text: selectedPhotoIds.length
                ? `${selectedPhotoIds.length} photos selected on Home.`
                : 'Select photos on Home to use this option.',
            },
            {
              mode: 'all',
              title: 'All photos',
              text: 'Create a complete collection without filtering.',
            },
          ] as const).map((option) => (
            <Pressable
              key={option.mode}
              accessibilityRole="button"
              accessibilityState={{ selected: albumMode === option.mode }}
              disabled={option.mode === 'selected' && selectedPhotoIds.length === 0}
              onPress={() => {
                setAlbumMode(option.mode);
                if (!albumName.trim()) {
                  setAlbumName(
                    option.mode === 'best'
                      ? 'Best moments'
                      : option.mode === 'favorites'
                        ? 'Favorites'
                        : option.mode === 'all'
                          ? 'All photos'
                          : option.mode === 'semantic'
                            ? 'Semantic collection'
                            : 'Selected moments',
                  );
                }
              }}
              style={[
                styles.albumModeRow,
                albumMode === option.mode && styles.albumModeRowActive,
                option.mode === 'selected' &&
                  selectedPhotoIds.length === 0 &&
                  styles.disabled,
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.optionTitle}>{option.title}</Text>
                <Text style={styles.optionSubtitle}>{option.text}</Text>
              </View>
              <View
                style={[
                  styles.albumModeCheck,
                  albumMode === option.mode && styles.albumModeCheckActive,
                ]}
              >
                {albumMode === option.mode ? (
                  <Check size={12} color={colors.white} />
                ) : null}
              </View>
            </Pressable>
          ))}
        </View>
        {albumMode === 'semantic' ? (
          <>
            <Field
              label="Describe what belongs in this album"
              placeholder="e.g. friends dancing at a wedding"
              value={albumPrompt}
              onChangeText={setAlbumPrompt}
            />
            <Text style={styles.albumSemanticNote}>
              {semanticResourcesReady()
                ? 'Semantic models are ready on this device.'
                : `Optional MobileCLIP research models need a one-time ${semanticModelSizeMb()} MB download.`}
              {' '}Photo embeddings and prompts stay on this device.
            </Text>
            {albumProgress !== null ? (
              <View style={styles.updateDownload}>
                <View style={styles.progressHeader}>
                  <Text style={styles.progressPhase}>{albumProgressPhase}</Text>
                  <Text style={styles.progressPercent}>{albumProgress}%</Text>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${albumProgress}%` },
                    ]}
                  />
                </View>
              </View>
            ) : null}
          </>
        ) : null}
        <Field
          label="Album name"
          placeholder="e.g. Favorite moments"
          value={albumName}
          onChangeText={setAlbumName}
        />
        <Field
          label="Description (optional)"
          placeholder="A note for this collection"
          multiline
          value={albumDescription}
          onChangeText={setAlbumDescription}
        />
        <Button
          icon={FolderHeart}
          onPress={async () => {
            if (!albumName.trim()) return;
            if (albumMode === 'semantic' && !albumPrompt.trim()) return;
            setAlbumError('');
            setSubmitting(true);
            try {
              await onCreateAlbum(
                albumName,
                albumDescription,
                albumMode,
                albumPrompt,
                (percent, phase) => {
                  setAlbumProgress(percent);
                  setAlbumProgressPhase(phase);
                },
              );
              setAlbumName('');
              setAlbumDescription('');
              setAlbumPrompt('');
              setAlbumProgress(null);
            } catch (error) {
              setAlbumError(
                error instanceof Error
                  ? error.message
                  : 'Could not create this album.',
              );
            } finally {
              setSubmitting(false);
            }

          }}
          disabled={submitting}
        >
          {submitting
            ? 'Building album…'
            : albumMode === 'semantic' && !semanticResourcesReady()
              ? 'Download model and create'
              : 'Create album'}
        </Button>
        {albumError ? <Text style={styles.inlineError}>{albumError}</Text> : null}
      </View>
    );
  }

  if (sheet === 'addToAlbum') {
    title = 'Add to album';
    subtitle = `${selectedPhotoIds.length} selected photos`;
    content = (
      <View>
        {localAlbums.length ? (
          localAlbums.map((album) => (
            <Pressable
              key={album.id}
              accessibilityRole="button"
              onPress={() => onAddSelectedToAlbum(album.id)}
              style={styles.optionRow}
            >
              <View style={styles.optionIcon}>
                <FolderHeart size={19} color={colors.teal} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.optionTitle}>{album.name}</Text>
                <Text style={styles.optionText}>{album.photo_count} photos</Text>
              </View>
              <ChevronRight size={18} color={colors.muted} />
            </Pressable>
          ))
        ) : (
          <View style={styles.emptyState}>
            <FolderHeart size={28} color={colors.muted} />
            <Text style={styles.emptyTitle}>No local albums yet</Text>
            <Text style={styles.emptyText}>Create an album from these selected photos.</Text>
          </View>
        )}
        <Button icon={Plus} onPress={() => onOpen('createAlbum')}>
          Create new album
        </Button>
      </View>
    );
  }

  if (sheet === 'storage') {
    const total =
      storageUsage.photosBytes +
      storageUsage.faceThumbnailsBytes +
      storageUsage.modelBytes +
      storageUsage.temporaryBytes;
    const formatBytes = (bytes: number) =>
      bytes > 1024 * 1024
        ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
        : `${Math.round(bytes / 1024)} KB`;
    title = 'Device storage';
    subtitle = `${formatBytes(total)} used by QuackSort`;
    content = (
      <View>
        {[
          ['Private previews and metadata', storageUsage.photosBytes],
          ['Generated face thumbnails', storageUsage.faceThumbnailsBytes],
          ['Sorting models', storageUsage.modelBytes],
          ['Temporary downloads', storageUsage.temporaryBytes],
        ].map(([label, bytes]) => (
          <View key={String(label)} style={styles.storageRow}>
            <Text style={styles.optionTitle}>{label}</Text>
            <Text style={styles.storageValue}>{formatBytes(Number(bytes))}</Text>
          </View>
        ))}
        <Button variant="secondary" icon={X} onPress={onClearTemporary}>
          Clear temporary downloads
        </Button>
        <View style={{ height: 10 }} />
        <Button
          variant="quiet"
          icon={X}
          onPress={() =>
            Alert.alert(
              'Clear imported photos?',
              'This removes QuackSort previews, metadata, albums, people, and generated thumbnails. Original photos in your phone gallery and downloaded models are kept.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Clear local gallery', style: 'destructive', onPress: onClearAll },
              ],
            )
          }
        >
          Clear all QuackSort photos
        </Button>
      </View>
    );
  }

  if (sheet === 'album' && selectedAlbum) {
    title = 'Edit album';
    subtitle = `${albumPhotoIds.length} photos selected`;
    content = (
      <View>
        <Field
          label="Album name"
          placeholder="Album name"
          value={albumNameEdit}
          onChangeText={setAlbumNameEdit}
        />
        <View style={styles.albumEditGrid}>
          {galleryPhotos.map((photo) => {
            const selected = albumPhotoIds.includes(photo.id);
            return (
              <Pressable
                key={photo.id}
                accessibilityRole="button"
                onPress={() =>
                  setAlbumPhotoIds((current) =>
                    selected ? current.filter((id) => id !== photo.id) : [...current, photo.id],
                  )
                }
                style={[styles.albumEditPhoto, selected && styles.albumEditPhotoSelected]}
              >
                <SmartImage
                  source={photo.local_thumbnail ?? { uri: absoluteApiUrl(photo.thumbnail_url) }}
                  style={styles.galleryImage}
                  resizeMode="cover"
                />
                {selected ? (
                  <View style={styles.photoSelection}>
                    <Check size={14} color={colors.white} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <Button
          icon={Check}
          disabled={!albumNameEdit.trim()}
          onPress={() => {
            onRenameAlbum(selectedAlbum, albumNameEdit.trim());
            onUpdateAlbumPhotos(selectedAlbum, albumPhotoIds);
          }}
        >
          Save album
        </Button>
        <View style={{ height: 10 }} />
        <Button
          variant="quiet"
          icon={X}
          onPress={() =>
            Alert.alert(
              `Delete ${selectedAlbum.name}?`,
              'The album will be removed. Photos stay in your gallery.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete album', style: 'destructive', onPress: () => onDeleteAlbum(selectedAlbum) },
              ],
            )
          }
        >
          Delete album
        </Button>
      </View>
    );
  }

  if (sheet === 'share') {
    title = 'Sharing not available offline';
    subtitle = 'Private links and uploads are intentionally disabled in local mode.';
    content = (
      <View>
        <View style={styles.emptyState}>
          <LockKeyhole size={30} color={colors.teal} />
          <Text style={styles.emptyTitle}>Your photos stay on this device</Text>
          <Text style={[styles.emptyText, { textAlign: 'center' }]}>
            Cloud links and ZIP export will appear only after a real local/offline export path is implemented.
          </Text>
        </View>
        <Button variant="secondary" onPress={onClose}>
          Got it
        </Button>
      </View>
    );
  }

  if (sheet === 'profile') {
    title = 'Your profile';
    subtitle = 'This name and photo are stored only on this device.';
    content = (
      <View>
        <View style={styles.profileEditAvatar}>
          <Avatar
            person={{
              initials:
                profileName
                  .split(' ')
                  .map((part) => part[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase() || 'ME',
              color: '#1F6F78',
              avatarUrl: profile.avatarUri,
            }}
            size={92}
          />
        </View>
        <Field
          label="Display name"
          placeholder="Your name"
          value={profileName}
          onChangeText={setProfileName}
        />
        <Button
          variant="secondary"
          icon={Images}
          onPress={async () => {
            const picked = await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              allowsMultipleSelection: false,
              quality: 0.9,
            });
            if (picked.canceled) return;
            const avatarUri = await storeAvatarPhoto(picked.assets[0].uri, 'profile-avatar');
            onSaveProfile(profileName.trim() || profile.name, avatarUri);
          }}
        >
          {profile.avatarUri ? 'Change profile photo' : 'Add profile photo'}
        </Button>
        <View style={{ height: 10 }} />
        <Button
          icon={Check}
          disabled={!profileName.trim()}
          onPress={() => onSaveProfile(profileName.trim(), profile.avatarUri)}
        >
          Save profile
        </Button>
        {profile.avatarUri ? (
          <>
            <View style={{ height: 10 }} />
            <Button
              variant="quiet"
              icon={X}
              onPress={() => onSaveProfile(profileName.trim() || profile.name, undefined)}
            >
              Remove profile photo
            </Button>
          </>
        ) : null}
      </View>
    );
  }

  return (
    sheet === 'gallery' && selectedGalleryPhoto ? (
      <Modal
        transparent={false}
        visible
        animationType="fade"
        onRequestClose={onClose}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <View style={styles.immersiveViewer}>
          <SmartImage
            source={
              selectedGalleryPhoto.local_thumbnail ??
              {
                uri: absoluteApiUrl(
                  selectedGalleryPhoto.source_url ||
                    selectedGalleryPhoto.thumbnail_url,
                ),
              }
            }
            style={styles.immersiveViewerImage}
            resizeMode="contain"
          />
          <View style={styles.immersiveTopBar}>
            <IconButton
              icon={ArrowLeft}
              label="Back"
              dark
              onPress={
                galleryPhotos.length === 1
                  ? onClose
                  : () => setSelectedGalleryPhoto(null)
              }
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.immersiveTitle} numberOfLines={1}>
                {selectedGalleryPhoto.original_name}
              </Text>
              <Text style={styles.immersiveMeta}>
                {selectedGalleryPhoto.face_count} faces · Quality{' '}
                {Math.round(
                  (selectedGalleryPhoto.raw_quality.total_score || 0) * 100,
                )}
              </Text>
            </View>
          </View>
          <View style={styles.immersiveBottomBar}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void onToggleFavorite(selectedGalleryPhoto.id)}
              style={styles.immersiveAction}
            >
              <HeartHandshake
                size={22}
                color={
                  favoritePhotoIds.includes(selectedGalleryPhoto.id)
                    ? colors.yellow
                    : colors.white
                }
              />
              <Text style={styles.immersiveActionText}>
                {favoritePhotoIds.includes(selectedGalleryPhoto.id)
                  ? 'Favorited'
                  : 'Favorite'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpen('share')}
              style={styles.immersiveAction}
            >
              <Share2 size={22} color={colors.white} />
              <Text style={styles.immersiveActionText}>Share</Text>
            </Pressable>
            {selectedGalleryPhoto.id.startsWith('device-') ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void onDeletePhoto(selectedGalleryPhoto)}
                style={styles.immersiveAction}
              >
                <X size={22} color={colors.white} />
                <Text style={styles.immersiveActionText}>Remove</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>
    ) : sheet === 'person' && person ? (
      <Modal
        transparent={false}
        visible
        animationType="fade"
        onRequestClose={onClose}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <SafeAreaView style={styles.personRoute} edges={['top', 'left', 'right']}>
          <View style={styles.personRouteHeader}>
            <IconButton icon={ArrowLeft} label="Back" onPress={onClose} />
            <Text style={styles.personRouteTitle} numberOfLines={1}>
              {person.name}
            </Text>
            <IconButton
              icon={Share2}
              label="Share person"
              onPress={() => onOpen('share')}
            />
          </View>
          <ScrollView
            contentContainerStyle={styles.personRouteContent}
            showsVerticalScrollIndicator={false}
          >
            {content}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    ) : (
    <Modal transparent visible animationType="slide" onRequestClose={onClose}>
      <SheetShell
        title={title}
        subtitle={subtitle}
        onClose={onClose}
        fullHeight={
          sheet === 'gallery' ||
          sheet === 'createAlbum' ||
          sheet === 'addToAlbum' ||
          sheet === 'album' ||
          sheet === 'connections'
        }
      >
        {content}
      </SheetShell>
    </Modal>
    )
  );
}

function QuackSortApp() {
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<Screen>('home');
  const [sheet, setSheet] = useState<Sheet>(null);
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
  const [personPhotos, setPersonPhotos] = useState<ApiPhoto[]>([]);
  const [toast, setToast] = useState('');
  const [serverOnline, setServerOnline] = useState(false);
  const [backendEvent, setBackendEvent] = useState<ApiEvent | null>(null);
  const [backendPeople, setBackendPeople] = useState<Person[] | null>(null);
  const [backendAlbums, setBackendAlbums] = useState<ApiAlbum[] | null>(null);
  const [localAlbums, setLocalAlbums] = useState<ApiAlbum[]>([]);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [backendPhotos, setBackendPhotos] = useState<ApiPhoto[] | null>([]);
  const [localPeople, setLocalPeople] = useState<Person[]>([]);
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [profile, setProfile] = useState<{ name: string; avatarUri?: string }>({
    name: 'My gallery',
  });
  const [localSortState, setLocalSortState] = useState<LocalSortState>(emptyLocalSortState());
  const [eventEnrollments, setEventEnrollments] = useState<EventEnrollment[]>([]);
  const [devicePhotos, setDevicePhotos] = useState<ApiPhoto[]>([]);
  const devicePhotosRef = useRef<ApiPhoto[]>([]);
  const [libraryReady, setLibraryReady] = useState(false);
  const importCancelRef = useRef(false);
  const [importProgress, setImportProgress] = useState<{ completed: number; total: number } | null>(
    null,
  );
  const [storageUsage, setStorageUsage] = useState<LocalStorageUsage>({
    photosBytes: 0,
    faceThumbnailsBytes: 0,
    modelBytes: 0,
    temporaryBytes: 0,
  });
  const [galleryTitle, setGalleryTitle] = useState('Best of this event');
  const [galleryPhotos, setGalleryPhotos] = useState<ApiPhoto[]>([]);
  const [syncRevision, setSyncRevision] = useState('');
  const [favoritePhotoIds, setFavoritePhotoIds] = useState<string[]>([]);
  const reduceMotion = useReduceMotion();
  const fade = useRef(new Animated.Value(1)).current;
  const translate = useRef(new Animated.Value(0)).current;
  const visiblePhotos = useMemo(
    () => [...devicePhotos, ...(backendPhotos || [])],
    [backendPhotos, devicePhotos],
  );
  const visibleAlbums = useMemo(
    () => [...localAlbums, ...(backendAlbums || [])],
    [backendAlbums, localAlbums],
  );
  const selectedAlbum = useMemo(
    () => localAlbums.find((album) => album.id === selectedAlbumId) || null,
    [localAlbums, selectedAlbumId],
  );
  const visiblePeople = useMemo(
    () =>
      [...(backendPeople || []), ...localPeople].filter(
        (person) => !person.id.startsWith('local-') || person.photos >= MIN_PERSON_PHOTOS,
      ),
    [backendPeople, localPeople],
  );
  const connectionGraph = useMemo(
    () => buildLocalConnections(devicePhotos, localPeople),
    [devicePhotos, localPeople],
  );

  useEffect(() => {
    if (Platform.OS === 'android') {
      void SystemUI.setBackgroundColorAsync(colors.canvas);
    }
    setStorageUsage(getLocalStorageUsage());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadLocalLibrary()
      .then((stored) => {
        if (cancelled) return;
        setDevicePhotos(stored.photos);
        setFavoritePhotoIds((current) => [
          ...new Set([...current, ...stored.favoritePhotoIds]),
        ]);
        setLocalAlbums(stored.albums);
        setLocalPeople(stored.people);
        setLocalSortState(stored.sortState);
        setEventEnrollments(stored.eventEnrollments || []);
        setProfile(stored.profile);
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('Could not restore local gallery', error);
          setToast('Could not restore the local gallery');
        }
      })
      .finally(() => {
        if (!cancelled) setLibraryReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    devicePhotosRef.current = devicePhotos;
  }, [devicePhotos]);

  useEffect(() => {
    if (!libraryReady) return;
    void saveLocalLibrary({
      photos: devicePhotos,
      favoritePhotoIds,
      albums: localAlbums,
      people: localPeople,
      sortState: localSortState,
      profile,
      eventId: backendEvent?.id,
      eventEnrollments,
    }).catch((error) => {
      console.error('Could not save local gallery', error);
      setToast('Could not save gallery changes on this device');
    });
  }, [
    devicePhotos,
    favoritePhotoIds,
    libraryReady,
    localAlbums,
    localPeople,
    localSortState,
    profile,
    backendEvent?.id,
    eventEnrollments,
  ]);
  useEffect(() => {
    if (!libraryReady) return;
    setStorageUsage(getLocalStorageUsage());
  }, [devicePhotos.length, libraryReady, localPeople.length]);

  const changeScreen = (next: Screen) => {
    if (next === screen) return;
    appTap();
    if (reduceMotion) {
      fade.setValue(1);
      translate.setValue(0);
      setScreen(next);
      return;
    }
    Animated.parallel([
      Animated.timing(fade, { toValue: 0, duration: 110, useNativeDriver: nativeAnimations }),
      Animated.timing(translate, {
        toValue: 8,
        duration: 110,
        useNativeDriver: nativeAnimations,
      }),
    ]).start(() => {
      setScreen(next);
      translate.setValue(8);
      Animated.parallel([
        Animated.timing(fade, {
          toValue: 1,
          duration: 180,
          useNativeDriver: nativeAnimations,
        }),
        Animated.timing(translate, {
          toValue: 0,
          duration: 180,
          useNativeDriver: nativeAnimations,
        }),
      ]).start();
    });
  };

  const showSuccess = useCallback((message: string) => {
    setSheet(null);
    setToast(message);
    setTimeout(() => setToast(''), 2600);
  }, []);

  const addDevicePhotos = useCallback(async (
    assets: Array<{ uri: string; fileName?: string | null; sourceId?: string }>,
  ) => {
    const selected: ApiPhoto[] = [];
    const existingIds = new Set(devicePhotosRef.current.map((photo) => photo.id));
    importCancelRef.current = false;
    setImportProgress({ completed: 0, total: assets.length });
    try {
      for (const [index, asset] of assets.entries()) {
        if (importCancelRef.current) break;
        const next = await storePickerPhoto(
          asset.uri,
          asset.fileName,
          index,
          asset.sourceId,
        );
        if (!existingIds.has(next.id)) {
          selected.push(next);
          existingIds.add(next.id);
        }
        setImportProgress({ completed: index + 1, total: assets.length });
      }
    } finally {
      setDevicePhotos((current) => [...selected, ...current]);
      setStorageUsage(getLocalStorageUsage());
      setImportProgress(null);
    }
    return selected.length;
  }, []);

  const pickSelectedDevicePhotos = useCallback(async () => {
    try {
      const picker = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 100,
        quality: 1,
      });
      if (picker.canceled) return;
      const count = await addDevicePhotos(
        picker.assets.map((asset) => ({
          uri: asset.uri,
          fileName: asset.fileName,
          sourceId: asset.assetId || asset.uri,
        })),
      );
      showSuccess(`${count} photos added from this device`);
    } catch (error) {
      showSuccess(error instanceof Error ? error.message : 'Could not access device photos.');
    }
  }, [addDevicePhotos, showSuccess]);

  const importEntirePhotoLibrary = useCallback(async () => {
    try {
      const permission = await MediaLibrary.requestPermissionsAsync(false, ['photo']);
      if (permission.status !== 'granted' || permission.accessPrivileges === 'none') {
        Alert.alert(
          'Photo access is required',
          'Allow photo access in Settings to index the full library. QuackSort reads the originals in place and stores only small previews and face metadata.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open settings', onPress: () => void Linking.openSettings() },
          ],
        );
        return;
      }

      setToast('Reading your photo library…');
      const assets: Array<{ uri: string; fileName: string; sourceId: string }> = [];
      let cursor: string | undefined;
      do {
        const page = await MediaLibrary.getAssetsAsync({
          first: 500,
          after: cursor,
          mediaType: MediaLibrary.MediaType.photo,
          sortBy: MediaLibrary.SortBy.creationTime,
        });
        assets.push(
          ...page.assets.map((asset) => ({
            uri: asset.uri,
            fileName: asset.filename || `photo-${asset.id}.jpg`,
            sourceId: asset.id,
          })),
        );
        cursor = page.hasNextPage ? page.endCursor : undefined;
      } while (cursor);

      if (!assets.length) {
        showSuccess('No photos were found in the approved library');
        return;
      }
      const count = await addDevicePhotos(assets);
      showSuccess(`${count} photos added to your local QuackSort library`);
    } catch (error) {
      showSuccess(
        error instanceof Error ? error.message : 'Could not import the full photo library.',
      );
    }
  }, [addDevicePhotos, showSuccess]);

  const importDevicePhotos = useCallback(() => {
    Alert.alert(
      'Add photos from this device',
      'Choose a few photos, or grant photo-library access to index all approved photos. QuackSort keeps originals in place and stores only small previews and face metadata.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Choose photos', onPress: () => void pickSelectedDevicePhotos() },
        { text: 'Import all photos', onPress: () => void importEntirePhotoLibrary() },
      ],
    );
  }, [importEntirePhotoLibrary, pickSelectedDevicePhotos]);

  const clearTemporaryStorage = useCallback(() => {
    clearTemporaryFiles();
    setStorageUsage(getLocalStorageUsage());
    showSuccess('Temporary downloads cleared');
  }, [showSuccess]);

  const clearAllImportedPhotos = useCallback(() => {
    clearAllLocalPhotos();
    setDevicePhotos([]);
    setLocalAlbums([]);
    setLocalPeople([]);
    setFavoritePhotoIds([]);
    setLocalSortState(emptyLocalSortState());
    setProfile({ name: 'My gallery' });
    setSelectedPhotoIds([]);
    setStorageUsage(getLocalStorageUsage());
    showSuccess('QuackSort previews and metadata cleared');
  }, [showSuccess]);

  const deleteDevicePhoto = useCallback(
    async (photo: ApiPhoto) => {
      await removeStoredPhoto(photo);
      setDevicePhotos((current) => current.filter((item) => item.id !== photo.id));
      setFavoritePhotoIds((current) => current.filter((id) => id !== photo.id));
      setLocalSortState((current) => {
        const facesByPhoto = { ...current.facesByPhoto };
        delete facesByPhoto[photo.id];
        return {
          ...current,
          facesByPhoto,
          centroids: recalculateLocalCentroids(facesByPhoto),
        };
      });
      setLocalAlbums((current) =>
        current.map((album) => ({
          ...album,
          photo_ids: album.photo_ids.filter((id) => id !== photo.id),
          photo_count: album.photo_ids.filter((id) => id !== photo.id).length,
          cover_photo_id: album.cover_photo_id === photo.id ? null : album.cover_photo_id,
        })),
      );
      showSuccess('Photo removed from QuackSort');
    },
    [showSuccess],
  );

  const applyLocalSortResults = useCallback((sorted: ApiPhoto[], sortState: LocalSortState) => {
    const sortedDevicePhotos = sorted.filter((photo) => photo.id.startsWith('device-'));
    setDevicePhotos(sortedDevicePhotos);
    setLocalSortState(sortState);
    const clusterIds = [
      ...new Set(
        sortedDevicePhotos
          .flatMap((photo) => photo.person_ids),
      ),
    ].sort((left, right) => left - right);
    setLocalPeople((current) =>
      clusterIds.map((clusterId, index) => {
        const existing = current.find((person) => person.id === `local-${clusterId}`);
        const identity = sortState.identityMatches?.[String(clusterId)];
        const existingIsCustom =
          existing && !/^Quack \d+$/.test(existing.name);
        const name =
          (existingIsCustom ? existing.name : undefined) ||
          identity?.alias ||
          identity?.name ||
          `Quack ${index + 1}`;
        const initials =
          name
            .split(' ')
            .filter(Boolean)
            .map((part) => part[0])
            .join('')
            .slice(0, 2)
            .toUpperCase() || `Q${index + 1}`;
        return {
          id: `local-${clusterId}`,
          name,
          initials,
          photos: sortedDevicePhotos.filter((photo) => photo.person_ids.includes(clusterId))
            .length,
          confidence: localClusterConfidence(sortState.facesByPhoto, clusterId),
          color: existing?.color || personColors[index % personColors.length],
          enrollmentId: identity?.enrollmentId || existing?.enrollmentId,
          avatarUrl:
            existing?.avatarUrl ||
            localClusterAvatar(sortState.facesByPhoto, clusterId),
        };
      }),
    );
  }, []);

  useEffect(() => {
    if (
      !libraryReady ||
      !eventEnrollments.length ||
      !Object.keys(localSortState.facesByPhoto).length
    ) {
      return;
    }
    const identity = matchEnrollments(localSortState, eventEnrollments);
    const nextState: LocalSortState = {
      ...localSortState,
      identityMatches: identity.matches,
      identitySuggestions: identity.suggestions,
      identityCorrections: identity.corrections,
    };
    if (JSON.stringify(nextState) !== JSON.stringify(localSortState)) {
      applyLocalSortResults(devicePhotos, nextState);
    }
  }, [applyLocalSortResults, devicePhotos, eventEnrollments, libraryReady]);

  const renamePerson = useCallback((person: Person, name: string) => {
    const initials = name
      .split(' ')
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    const update = (item: Person) =>
      item.id === person.id ? { ...item, name, initials } : item;
    setLocalPeople((current) => current.map(update));
    setSelectedPerson((current) => (current?.id === person.id ? update(current) : current));
    if (person.enrollmentId && person.id.startsWith('local-')) {
      const clusterId = Number(person.id.replace('local-', ''));
      const enrollmentId = person.enrollmentId;
      const correction = {
        clusterId,
        enrollmentId,
        decision: 'confirm' as const,
        alias: name,
        updatedAt: new Date().toISOString(),
      };
      setLocalSortState((current) => ({
        ...current,
        identityCorrections: [
          ...(current.identityCorrections || []).filter(
            (item) =>
              item.clusterId !== clusterId ||
              item.enrollmentId !== enrollmentId,
          ),
          correction,
        ],
        identityMatches: {
          ...(current.identityMatches || {}),
          [String(clusterId)]: {
            ...(current.identityMatches?.[String(clusterId)] || {
              enrollmentId,
              name: person.name,
              distance: 0,
              source: 'confirmed' as const,
            }),
            source: 'confirmed',
            alias: name,
          },
        },
      }));
      if (serverOnline && backendEvent) {
        void saveIdentityCorrection(backendEvent.id, {
          ...correction,
          clientId: `mobile-${Platform.OS}`,
        }).catch((error) =>
          console.error('Could not sync identity alias', error),
        );
      }
    }
    showSuccess(`${person.name} renamed to ${name}`);
  }, [backendEvent, serverOnline, showSuccess]);

  const resolveIdentitySuggestion = useCallback(
    (
      suggestion: IdentitySuggestion,
      enrollmentId: string,
      decision: 'confirm' | 'reject',
    ) => {
      const candidate = suggestion.candidates.find(
        (item) => item.enrollmentId === enrollmentId,
      );
      if (!candidate) return;
      const correction = {
        clusterId: suggestion.clusterId,
        enrollmentId,
        decision,
        updatedAt: new Date().toISOString(),
      };
      setLocalSortState((current) => ({
        ...current,
        identitySuggestions: (current.identitySuggestions || []).filter(
          (item) => item.clusterId !== suggestion.clusterId,
        ),
        identityCorrections: [
          ...(current.identityCorrections || []).filter(
            (item) =>
              item.clusterId !== suggestion.clusterId ||
              item.enrollmentId !== enrollmentId,
          ),
          correction,
        ],
        identityMatches:
          decision === 'confirm'
            ? {
                ...(current.identityMatches || {}),
                [String(suggestion.clusterId)]: {
                  enrollmentId,
                  name: candidate.name,
                  distance: candidate.distance,
                  source: 'confirmed',
                },
              }
            : current.identityMatches,
      }));
      if (decision === 'confirm') {
        setLocalPeople((current) =>
          current.map((person) =>
            person.id === `local-${suggestion.clusterId}`
              ? {
                  ...person,
                  name: candidate.name,
                  initials: candidate.name
                    .split(' ')
                    .filter(Boolean)
                    .map((part) => part[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase(),
                  enrollmentId,
                }
              : person,
          ),
        );
      }
      if (serverOnline && backendEvent) {
        void saveIdentityCorrection(backendEvent.id, {
          ...correction,
          clientId: `mobile-${Platform.OS}`,
        }).catch((error) =>
          console.error('Could not sync identity correction', error),
        );
      }
      showSuccess(
        decision === 'confirm'
          ? `${candidate.name} confirmed`
          : `${candidate.name} rejected for this group`,
      );
    },
    [backendEvent, serverOnline, showSuccess],
  );

  const deletePerson = useCallback((person: Person) => {
    const clusterId = person.id.startsWith('local-')
      ? Number(person.id.replace('local-', ''))
      : null;
    setLocalPeople((current) => current.filter((item) => item.id !== person.id));
    if (clusterId !== null) {
      setDevicePhotos((current) =>
        current.map((photo) => {
          if (!photo.person_ids.includes(clusterId)) return photo;
          const personIds = photo.person_ids.filter((id) => id !== clusterId);
          return {
            ...photo,
            person_ids: personIds,
            status: personIds.length ? photo.status : 'pending',
          };
        }),
      );
      setLocalSortState((current) => {
        const facesByPhoto = Object.fromEntries(
          Object.entries(current.facesByPhoto).map(([photoId, faces]) => [
            photoId,
            faces.filter((face) => face.cluster !== clusterId),
          ]),
        );
        const identityMatches = { ...(current.identityMatches || {}) };
        delete identityMatches[String(clusterId)];
        return {
          ...current,
          facesByPhoto,
          centroids: recalculateLocalCentroids(facesByPhoto),
          identityMatches,
          identitySuggestions: (current.identitySuggestions || [])
            .filter((item) => item.clusterId !== clusterId),
        };
      });
    }
    setSelectedPerson(null);
    setSheet(null);
    showSuccess(`${person.name} removed; photos were kept`);
  }, [showSuccess]);

  const mergePerson = useCallback(
    (person: Person, target: Person) => {
      const sourceId = Number(person.id.replace('local-', ''));
      const targetId = Number(target.id.replace('local-', ''));
      setDevicePhotos((current) =>
        current.map((photo) => ({
          ...photo,
          person_ids: [
            ...new Set(
              photo.person_ids.map((id) => (id === sourceId ? targetId : id)),
            ),
          ],
        })),
      );
      setLocalSortState((current) => {
        const facesByPhoto = Object.fromEntries(
          Object.entries(current.facesByPhoto).map(([photoId, faces]) => [
            photoId,
            faces.map((face) => ({
              ...face,
              cluster: face.cluster === sourceId ? targetId : face.cluster,
            })),
          ]),
        );
        const sourceIdentity = current.identityMatches?.[String(sourceId)];
        const identityMatches = { ...(current.identityMatches || {}) };
        delete identityMatches[String(sourceId)];
        if (sourceIdentity && !identityMatches[String(targetId)]) {
          identityMatches[String(targetId)] = sourceIdentity;
        }
        return {
          ...current,
          facesByPhoto,
          centroids: recalculateLocalCentroids(facesByPhoto),
          identityMatches,
          identitySuggestions: (current.identitySuggestions || [])
            .filter((item) => item.clusterId !== sourceId && item.clusterId !== targetId),
        };
      });
      setLocalPeople((current) =>
        current
          .filter((item) => item.id !== person.id)
          .map((item) =>
            item.id === target.id
              ? {
                  ...item,
                  photos: devicePhotos.filter((photo) =>
                    photo.person_ids.some((id) => id === sourceId || id === targetId),
                  ).length,
                }
              : item,
          ),
      );
      showSuccess(`${person.name} merged into ${target.name}`);
    },
    [devicePhotos, showSuccess],
  );

  const splitPerson = useCallback(
    (person: Person, photoIds: string[]) => {
      if (!photoIds.length) return;
      const sourceId = Number(person.id.replace('local-', ''));
      const newId = Math.max(
        localSortState.nextClusterId,
        ...Object.values(localSortState.facesByPhoto)
          .flat()
          .map((face) => face.cluster + 1),
        0,
      );
      setDevicePhotos((current) =>
        current.map((photo) =>
          photoIds.includes(photo.id)
            ? {
                ...photo,
                person_ids: [
                  ...photo.person_ids.filter((id) => id !== sourceId),
                  newId,
                ],
              }
            : photo,
        ),
      );
      setLocalSortState((current) => {
        const selected = new Set(photoIds);
        const facesByPhoto = Object.fromEntries(
          Object.entries(current.facesByPhoto).map(([photoId, faces]) => [
            photoId,
            faces.map((face) =>
              selected.has(photoId) && face.cluster === sourceId
                ? { ...face, cluster: newId }
                : face,
            ),
          ]),
        );
        return {
          ...current,
          facesByPhoto,
          centroids: recalculateLocalCentroids(facesByPhoto),
          nextClusterId: Math.max(current.nextClusterId, newId + 1),
          identitySuggestions: (current.identitySuggestions || [])
            .filter((item) => item.clusterId !== sourceId),
        };
      });
      setLocalPeople((current) => [
        ...current.map((item) =>
          item.id === person.id
            ? {
                ...item,
                photos: Math.max(0, item.photos - photoIds.length),
              }
            : item,
        ),
        {
          id: `local-${newId}`,
          name: `Quack ${newId + 1}`,
          initials: `Q${newId + 1}`,
          photos: photoIds.length,
          confidence: person.confidence,
          color: personColors[newId % personColors.length],
        },
      ]);
      showSuccess(`${photoIds.length} photos moved into a new person`);
    },
    [localSortState, showSuccess],
  );

  const updatePersonAvatar = useCallback(
    async (person: Person) => {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: false,
        quality: 0.9,
      });
      if (picked.canceled) return;
      const avatarUrl = await storeAvatarPhoto(
        picked.assets[0].uri,
        `person-${person.id.replace(/[^a-zA-Z0-9_-]/g, '-')}-avatar`,
      );
      const update = (item: Person) =>
        item.id === person.id ? { ...item, avatarUrl } : item;
      setLocalPeople((current) => current.map(update));
      setSelectedPerson((current) => (current?.id === person.id ? update(current) : current));
      showSuccess(`${person.name} photo updated`);
    },
    [showSuccess],
  );

  const saveProfile = useCallback(
    (name: string, avatarUri?: string) => {
      setProfile({ name, avatarUri });
      showSuccess('Profile saved on this device');
    },
    [showSuccess],
  );

  const togglePhotoSelection = useCallback((photoId: string) => {
    setSelectedPhotoIds((current) =>
      current.includes(photoId)
        ? current.filter((id) => id !== photoId)
        : [...current, photoId],
    );
  }, []);

  const batchFavorite = useCallback(() => {
    if (!selectedPhotoIds.length) return;
    const shouldFavorite = selectedPhotoIds.some((id) => !favoritePhotoIds.includes(id));
    setFavoritePhotoIds((current) => {
      const next = new Set(current);
      selectedPhotoIds.forEach((id) =>
        shouldFavorite ? next.add(id) : next.delete(id),
      );
      return [...next];
    });
    setSelectedPhotoIds([]);
    showSuccess(shouldFavorite ? 'Selected photos favorited' : 'Selected photos unfavorited');
  }, [favoritePhotoIds, selectedPhotoIds, showSuccess]);

  const batchDelete = useCallback(() => {
    const count = selectedPhotoIds.length;
    Alert.alert(
      `Delete ${count} photos?`,
      'These photos will be removed from QuackSort, along with their previews and face metadata. Originals stay in your phone gallery.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const photos = devicePhotos.filter((photo) => selectedPhotoIds.includes(photo.id));
            await Promise.all(photos.map(removeStoredPhoto));
            setDevicePhotos((current) =>
              current.filter((photo) => !selectedPhotoIds.includes(photo.id)),
            );
            setFavoritePhotoIds((current) =>
              current.filter((id) => !selectedPhotoIds.includes(id)),
            );
            setLocalAlbums((current) =>
              current.map((album) => {
                const photoIds = album.photo_ids.filter(
                  (id) => !selectedPhotoIds.includes(id),
                );
                const albumPhotos = visiblePhotos.filter((photo) =>
                  photoIds.includes(photo.id),
                );
                return {
                  ...album,
                  photo_ids: photoIds,
                  photo_count: photoIds.length,
                  cover_photo_id: albumPhotos[0]?.id || null,
                  cover_url: albumPhotos[0]?.thumbnail_url || null,
                  photos: albumPhotos,
                };
              }),
            );
            setLocalSortState((current) => ({
              ...current,
              facesByPhoto: Object.fromEntries(
                Object.entries(current.facesByPhoto).filter(
                  ([photoId]) => !selectedPhotoIds.includes(photoId),
                ),
              ),
              centroids: recalculateLocalCentroids(
                Object.fromEntries(
                  Object.entries(current.facesByPhoto).filter(
                    ([photoId]) => !selectedPhotoIds.includes(photoId),
                  ),
                ),
              ),
            }));
            setSelectedPhotoIds([]);
            showSuccess(`${count} photos removed`);
          },
        },
      ],
    );
  }, [devicePhotos, selectedPhotoIds, showSuccess, visiblePhotos]);

  const addSelectedToAlbum = useCallback(
    (albumId: string) => {
      setLocalAlbums((current) =>
        current.map((album) => {
          if (album.id !== albumId) return album;
          const photoIds = [...new Set([...album.photo_ids, ...selectedPhotoIds])];
          const albumPhotos = visiblePhotos.filter((photo) => photoIds.includes(photo.id));
          return {
            ...album,
            photo_ids: photoIds,
            photo_count: photoIds.length,
            cover_photo_id: albumPhotos[0]?.id || null,
            cover_url: albumPhotos[0]?.thumbnail_url || null,
            photos: albumPhotos,
          };
        }),
      );
      setSelectedPhotoIds([]);
      showSuccess('Selected photos added to album');
    },
    [selectedPhotoIds, showSuccess, visiblePhotos],
  );

  const renameAlbum = useCallback(
    (album: ApiAlbum, name: string) => {
      setLocalAlbums((current) =>
        current.map((item) => (item.id === album.id ? { ...item, name } : item)),
      );
    },
    [],
  );

  const updateAlbumPhotos = useCallback(
    (album: ApiAlbum, photoIds: string[]) => {
      setLocalAlbums((current) =>
        current.map((item) => {
          if (item.id !== album.id) return item;
          const photos = visiblePhotos.filter((photo) => photoIds.includes(photo.id));
          return {
            ...item,
            photo_ids: photoIds,
            photo_count: photoIds.length,
            cover_photo_id: photos[0]?.id || null,
            cover_url: photos[0]?.thumbnail_url || null,
            photos,
          };
        }),
      );
      showSuccess('Album updated');
    },
    [showSuccess, visiblePhotos],
  );

  const deleteAlbum = useCallback(
    (album: ApiAlbum) => {
      setLocalAlbums((current) => current.filter((item) => item.id !== album.id));
      setSelectedAlbumId(null);
      showSuccess('Album deleted; photos were kept');
    },
    [showSuccess],
  );

  const refreshBackend = useCallback(async () => {
    if (!serverOnline || !backendEvent) return;
    const [apiPeople, apiAlbums, apiPhotos, events, templates] = await Promise.all([
      listPeople(backendEvent.id),
      listAlbums(backendEvent.id),
      listPhotos(backendEvent.id),
      listEvents(),
      listIdentityTemplates(backendEvent.id),
    ]);
    const active = events.find((event) => event.id === backendEvent.id);
    if (active) setBackendEvent(active);
    setBackendPeople(
      apiPeople.map((person, index) => ({
        id: String(person.id),
        name: person.name,
        initials:
          person.name
            .split(' ')
            .map((part) => part[0])
            .join('')
            .slice(0, 2)
            .toUpperCase() || `P${person.id}`,
        photos: person.photo_count,
        confidence: Math.max(0, Math.round((1 - person.cluster_radius) * 100)),
        color: personColors[index % personColors.length],
        avatarUrl: absoluteApiUrl(person.avatar_url),
      })),
    );
    setBackendAlbums(apiAlbums);
    setBackendPhotos(apiPhotos);
    setEventEnrollments(templates);
    setFavoritePhotoIds(
      apiPhotos.filter((photo) => photo.is_favorite).map((photo) => photo.id),
    );
  }, [backendEvent?.id, serverOnline]);

  useEffect(() => {
    if (DEMO_MODE) return;
    let cancelled = false;
    const connect = async () => {
      const online = await healthCheck();
      if (cancelled || !online) return;
      const events = await listEvents();
      if (cancelled) return;
      setServerOnline(true);
      if (events[0]) setBackendEvent(events[0]);
    };
    void connect();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!serverOnline || !backendEvent) return;
    void refreshBackend();
    void getSyncManifest(backendEvent.id).then((manifest) =>
      setSyncRevision(manifest.revision),
    );
  }, [backendEvent?.id, refreshBackend, serverOnline]);

  useEffect(() => {
    if (!serverOnline || !backendEvent) return;
    const timer = setInterval(() => {
      void getSyncManifest(backendEvent.id)
        .then((manifest) => {
          if (syncRevision && manifest.revision !== syncRevision) {
            setSyncRevision(manifest.revision);
            void refreshBackend();
          }
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [backendEvent?.id, refreshBackend, serverOnline, syncRevision]);

  const handleCreateEvent = useCallback(
    async (name: string, date: string) => {
      if (!serverOnline) {
        showSuccess('Demo event created locally');
        return;
      }
      const event = await createBackendEvent(name, date);
      setBackendEvent(event);
      setBackendPeople(null);
      setBackendAlbums(null);
      setBackendPhotos(null);
      showSuccess('Event created');
    },
    [serverOnline, showSuccess],
  );

  const handleCreateAlbum = useCallback(
    async (
      name: string,
      description: string,
      mode: AlbumCreationMode,
      semanticPrompt: string,
      onProgress: (percent: number, phase: string) => void,
    ) => {
      let semanticPhotos = visiblePhotos;
      if (mode === 'semantic') {
        if (!semanticResourcesReady()) {
          await downloadSemanticResources(onProgress);
        }
        onProgress(0, 'Indexing photos for semantic search');
        const semanticById = await indexPhotosForSemanticAlbums(
          visiblePhotos,
          (completed, total) => {
            onProgress(
              Math.round(55 + (completed / Math.max(1, total)) * 35),
              `Indexing photo ${completed}/${total}`,
            );
          },
        );
        if (semanticById.size) {
          semanticPhotos = visiblePhotos.map((photo) =>
            semanticById.has(photo.id)
              ? { ...photo, semantic_embedding: semanticById.get(photo.id) }
              : photo,
          );
          setDevicePhotos(
            semanticPhotos.filter((photo) => photo.id.startsWith('device-')),
          );
        }
        onProgress(92, `Finding “${semanticPrompt}”`);
        const matched = await findPhotosForPrompt(
          semanticPhotos,
          semanticPrompt,
        );
        semanticPhotos = matched;
        if (!matched.length) {
          throw new Error(
            'No photos matched this description closely enough. Try a shorter or broader prompt.',
          );
        }
      }
      const rankedPhotos = [
        ...(mode === 'semantic' ? semanticPhotos : visiblePhotos),
      ].sort(
        (left, right) =>
          (right.raw_quality.total_score || 0) -
          (left.raw_quality.total_score || 0),
      );
      const candidateIds =
        mode === 'semantic'
          ? rankedPhotos.map((photo) => photo.id)
          : mode === 'selected'
          ? selectedPhotoIds
          : mode === 'favorites'
            ? favoritePhotoIds
            : mode === 'best'
              ? rankedPhotos
                  .filter(
                    (photo) =>
                      (photo.raw_quality.total_score || 0) >= 0.55,
                  )
                  .slice(0, 50)
                  .map((photo) => photo.id)
              : rankedPhotos.map((photo) => photo.id);
      const bestFallback = rankedPhotos.slice(0, 24).map((photo) => photo.id);
      const photoIds =
        mode === 'best' && candidateIds.length === 0
          ? bestFallback
          : candidateIds;
      if (!photoIds.length) {
        showSuccess(
          mode === 'favorites'
            ? 'Favorite a few photos before creating this album'
            : 'There are no photos available for this album',
        );
        return;
      }
      if (!serverOnline || !backendEvent || mode !== 'best') {
        const albumPhotos = photoIds
          .map((id) =>
            (mode === 'semantic' ? semanticPhotos : visiblePhotos).find(
              (photo) => photo.id === id,
            ),
          )
          .filter((photo): photo is ApiPhoto => Boolean(photo));
        const album: ApiAlbum = {
          id: `local-album-${Date.now()}`,
          name,
          description,
          person_ids: [],
          photo_ids: photoIds,
          photo_count: photoIds.length,
          cover_photo_id: photoIds[0] || null,
          cover_url: albumPhotos[0]?.thumbnail_url || null,
          top_score: Math.max(
            0,
            ...albumPhotos.map((photo) => photo.raw_quality.total_score || 0),
          ),
          photos: albumPhotos,
        };
        setLocalAlbums((current) => [album, ...current]);
        setSelectedPhotoIds([]);
        showSuccess(
          `Album created with ${albumPhotos.length} ${
            mode === 'best'
              ? 'best-ranked'
              : mode === 'semantic'
                ? 'semantic-match'
                : ''
          } photo${albumPhotos.length === 1 ? '' : 's'}`.replace('  ', ' '),
        );
        onProgress(100, 'Album ready');
        return;
      }
      await createBackendAlbum(backendEvent.id, {
        name,
        description,
        thresholds: { total_score: 50 },
      });
      await refreshBackend();
      showSuccess('Album created from quality-ranked photos');
    },
    [
      backendEvent,
      favoritePhotoIds,
      refreshBackend,
      selectedPhotoIds,
      serverOnline,
      showSuccess,
      visiblePhotos,
    ],
  );

  const handleJoinEvent = useCallback(
    async (eventCode: string) => {
      if (!serverOnline) {
        showSuccess('Start the local QuackSort backend to sync with desktop');
        return;
      }
      const joined = await joinByEventCode(eventCode);
      setBackendEvent(joined.event);
      void listIdentityTemplates(joined.event.id)
        .then(setEventEnrollments)
        .catch(() => setEventEnrollments([]));
      setSyncRevision(joined.manifest.revision);
      setBackendPeople(null);
      setBackendAlbums(null);
      setBackendPhotos(null);
      showSuccess(`Synced ${joined.event.name}`);
    },
    [serverOnline, showSuccess],
  );

  const toggleFavorite = useCallback(
    async (photoId: string) => {
      if (!serverOnline || !backendEvent) {
        const favorite = !favoritePhotoIds.includes(photoId);
        setFavoritePhotoIds((current) =>
          favorite ? [...current, photoId] : current.filter((id) => id !== photoId),
        );
        showSuccess(favorite ? 'Photo saved to favorites' : 'Photo removed from favorites');
        return;
      }
      const favorite = !favoritePhotoIds.includes(photoId);
      const result = await updatePhotoFavorites(
        backendEvent.id,
        [photoId],
        favorite,
      );
      setFavoritePhotoIds(result.photo_ids);
      showSuccess(favorite ? 'Photo saved to favorites' : 'Photo removed from favorites');
    },
    [backendEvent, favoritePhotoIds, serverOnline, showSuccess],
  );

  const openGallery = useCallback(
    async (albumId?: string) => {
      if (!visiblePhotos.length) {
        setGalleryTitle('Best of this event');
        setGalleryPhotos([]);
        setSheet('gallery');
        return;
      }
      if (!albumId) {
        setGalleryTitle('Best of this event');
        setGalleryPhotos(visiblePhotos);
        setSheet('gallery');
        return;
      }
      if (!serverOnline) {
        const album = visibleAlbums.find((item) => item.id === albumId);
        if (album) {
          setGalleryTitle(album.name);
          setGalleryPhotos(album.photos || []);
          setSheet('gallery');
        }
        return;
      }
      if (!backendEvent) {
        showSuccess('No active server event is available');
        return;
      }
      try {
        const album = await getAlbum(backendEvent.id, albumId);
        setGalleryTitle(album.name);
        setGalleryPhotos(album.photos || []);
        setSheet('gallery');
      } catch (error) {
        showSuccess(error instanceof Error ? error.message : 'Could not open album');
      }
    },
    [backendEvent, serverOnline, showSuccess, visibleAlbums, visiblePhotos],
  );

  const openPhoto = useCallback(
    (photo: ApiPhoto) => {
      setGalleryTitle(photo.original_name);
      setGalleryPhotos([photo]);
      setSheet('gallery');
    },
    [],
  );

  const openPersonGallery = useCallback(() => {
    if (!selectedPerson || !personPhotos.length) return;
    setGalleryTitle(`${selectedPerson.name}’s photos`);
    setGalleryPhotos(personPhotos);
    setSheet('gallery');
  }, [personPhotos, selectedPerson]);

  const openConnectionGallery = useCallback(
    (photoIds: string[], title: string) => {
      setGalleryTitle(title);
      setGalleryPhotos(
        visiblePhotos.filter((photo) => photoIds.includes(photo.id)),
      );
      setSheet('gallery');
    },
    [visiblePhotos],
  );

  return (
    <View style={styles.app}>
      <SafeAreaView style={styles.appFrame} edges={['top', 'left', 'right']}>
        <StatusBar style="dark" />
        <AppHeader
          screen={screen}
          onBack={() => changeScreen('home')}
          onShare={() => setSheet('share')}
          onProfile={() => changeScreen('more')}
          onNotifications={() => setSheet('notifications')}
          onBrand={() => setSheet('privacy')}
          onEvent={() => setSheet('events')}
          profile={profile}
        />
        <Animated.View
          style={[
            styles.screen,
            {
              opacity: fade,
              transform: [{ translateY: translate }],
            },
          ]}
        >
          {screen === 'home' ? (
            <View style={styles.screenLayer}>
            <HomeScreen
              backendEvent={backendEvent}
              backendPhotos={visiblePhotos}
              backendPeople={visiblePeople}
              onOpenPhoto={openPhoto}
              onImportPhotos={() => void importDevicePhotos()}
              favoritePhotoIds={favoritePhotoIds}
              selectedPhotoIds={selectedPhotoIds}
              onToggleSelection={togglePhotoSelection}
              onClearSelection={() => setSelectedPhotoIds([])}
              onBatchFavorite={batchFavorite}
              onBatchDelete={batchDelete}
              onBatchAlbum={() => {
                if (selectedPhotoIds.length) setSheet('addToAlbum');
              }}
              importProgress={importProgress}
              onCancelImport={() => {
                importCancelRef.current = true;
              }}
            />
            </View>
          ) : null}
          <View
            style={[styles.screenLayer, screen !== 'sort' && styles.screenLayerHidden]}
            accessibilityElementsHidden={screen !== 'sort'}
            importantForAccessibility={screen === 'sort' ? 'yes' : 'no-hide-descendants'}
            pointerEvents={screen === 'sort' ? 'auto' : 'none'}
          >
            <SortScreen
              eventId={serverOnline ? backendEvent?.id || null : null}
              eventPhotoCount={visiblePhotos.length}
              backendEvent={backendEvent}
              backendPhotos={visiblePhotos}
              peopleCount={visiblePeople.length}
              onRefresh={() => void refreshBackend()}
              onNotify={showSuccess}
              onDevicePhotosSelected={addDevicePhotos}
              onLocalPhotosSorted={applyLocalSortResults}
              localSortState={localSortState}
              eventEnrollments={eventEnrollments}
            />
          </View>
          {screen === 'people' ? (
            <View style={styles.screenLayer}>
            <PeopleScreen
              backendPeople={visiblePeople}
              identitySuggestions={localSortState.identitySuggestions || []}
              onResolveIdentity={resolveIdentitySuggestion}
              openPerson={(person) => {
                setSelectedPerson(person);
                setPersonPhotos([]);
                setSheet('person');
                if (!serverOnline) {
                  const clusterId = Number(person.id.replace('local-', ''));
                  setPersonPhotos(
                    devicePhotos.filter((photo) => photo.person_ids.includes(clusterId)),
                  );
                } else if (backendEvent && serverOnline) {
                  void listPersonPhotos(backendEvent.id, person.id)
                    .then(setPersonPhotos)
                    .catch(() => setPersonPhotos([]));
                }
              }}
            />
            </View>
          ) : null}
          {screen === 'albums' ? (
            <View style={styles.screenLayer}>
            <AlbumsScreen
              onCreate={() => setSheet('createAlbum')}
              backendAlbums={visibleAlbums}
              backendEvent={backendEvent}
              backendPhotos={visiblePhotos}
              onOpenGallery={(albumId) => void openGallery(albumId)}
              onOpenAlbumOptions={(albumId) => {
                const album = localAlbums.find((item) => item.id === albumId);
                if (!album) return;
                setSelectedAlbumId(album.id);
                setGalleryPhotos(visiblePhotos);
                setSheet('album');
              }}
            />
            </View>
          ) : null}
          <View
            style={[styles.screenLayer, screen !== 'more' && styles.screenLayerHidden]}
            accessibilityElementsHidden={screen !== 'more'}
            importantForAccessibility={screen === 'more' ? 'yes' : 'no-hide-descendants'}
            pointerEvents={screen === 'more' ? 'auto' : 'none'}
          >
            <MoreScreen
              openSheet={setSheet}
              openScreen={changeScreen}
              profile={profile}
            />
          </View>
        </Animated.View>
        <BottomNav current={screen} onChange={changeScreen} />
      </SafeAreaView>
      <AppSheet
        sheet={sheet}
        person={selectedPerson}
        onClose={() => setSheet(null)}
        onSuccess={showSuccess}
        onOpen={setSheet}
        onCreateEvent={handleCreateEvent}
        onCreateAlbum={handleCreateAlbum}
        onJoinEvent={handleJoinEvent}
        personPhotos={personPhotos}
        onOpenPersonGallery={openPersonGallery}
        backendEvent={backendEvent}
        galleryTitle={galleryTitle}
        galleryPhotos={galleryPhotos}
        favoritePhotoIds={favoritePhotoIds}
        onToggleFavorite={toggleFavorite}
        onDeletePhoto={deleteDevicePhoto}
        onRenamePerson={renamePerson}
        onDeletePerson={deletePerson}
        onUpdatePersonAvatar={updatePersonAvatar}
        onMergePerson={mergePerson}
        onSplitPerson={splitPerson}
        availablePeople={visiblePeople}
        profile={profile}
        onSaveProfile={saveProfile}
        selectedPhotoIds={selectedPhotoIds}
        localAlbums={localAlbums}
        selectedAlbum={selectedAlbum}
        onAddSelectedToAlbum={addSelectedToAlbum}
        onRenameAlbum={renameAlbum}
        onDeleteAlbum={deleteAlbum}
        onUpdateAlbumPhotos={updateAlbumPhotos}
        storageUsage={storageUsage}
        onClearTemporary={clearTemporaryStorage}
        onClearAll={clearAllImportedPhotos}
        connectionGraph={connectionGraph}
        onOpenConnection={openConnectionGallery}
        connectionPhotos={visiblePhotos}
      />
      {toast ? (
        <View style={[styles.toast, { top: insets.top + 12 }]}>
          <Check size={17} color={colors.white} />
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <QuackSortApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  app: {
    flex: 1,
    backgroundColor: Platform.OS === 'web' ? '#D9E5E2' : colors.canvas,
    alignItems: 'center',
  },
  appFrame: {
    flex: 1,
    width: '100%',
    maxWidth: wideLayout ? 510 : '100%',
    backgroundColor: colors.canvas,
    overflow: 'hidden',
    ...(wideLayout && Platform.OS === 'web'
      ? { marginVertical: 16, borderRadius: 28, boxShadow: '0 24px 80px rgba(18,48,58,.18)' }
      : {}),
  },
  header: {
    minHeight: 76,
    paddingTop: 10,
    paddingHorizontal: 20,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.canvas,
    zIndex: 2,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.ink,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoFrame: {
    width: 42,
    height: 42,
    borderRadius: 15,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.ink,
    shadowOpacity: 0.12,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  logoImage: {
    width: 48,
    height: 48,
  },
  brandText: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: -0.8,
    color: colors.ink,
  },
  brandTagline: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    marginTop: -1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonDark: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  notificationIndicator: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.yellow,
    borderWidth: 1.5,
    borderColor: colors.white,
  },
  profileButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  profileImage: {
    width: '100%',
    height: '100%',
  },
  profileText: {
    color: colors.white,
    fontWeight: '800',
    fontSize: 13,
  },
  screen: {
    flex: 1,
  },
  screenLayer: {
    flex: 1,
  },
  screenLayerHidden: {
    display: 'none',
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 24,
  },
  screenContent: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 24,
  },
  eventSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    padding: 14,
    backgroundColor: colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    shadowColor: colors.ink,
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  eventSelectorText: {
    flex: 1,
    paddingRight: 8,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#49A77B',
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1,
    fontWeight: '800',
    color: colors.muted,
  },
  eventName: {
    fontSize: 16,
    color: colors.ink,
    fontWeight: '800',
  },
  privacyBrandCard: {
    alignItems: 'center',
    borderRadius: 24,
    padding: 22,
    marginBottom: 10,
  },
  privacyBrandDuck: {
    width: 76,
    height: 76,
    borderRadius: 26,
    overflow: 'hidden',
    backgroundColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  privacyBrandDuckImage: {
    width: 66,
    height: 66,
  },
  privacyBrandTitle: {
    color: colors.white,
    fontSize: 24,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  privacyBrandText: {
    color: 'rgba(255,255,255,.76)',
    fontSize: 12,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 7,
  },
  privacyPromise: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    marginTop: 9,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  privacyPromiseIcon: {
    width: 42,
    height: 42,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tealSoft,
  },
  privacyPromiseTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '900',
  },
  privacyPromiseText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  eventMeta: {
    fontSize: 12,
    color: colors.muted,
    marginTop: 3,
  },
  eventCompactMeta: {
    color: colors.teal,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 3,
  },
  eventExpandedDetails: {
    marginTop: 2,
  },
  switchEventButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 9,
  },
  switchEventButtonText: {
    color: colors.teal,
    fontSize: 11,
    fontWeight: '800',
  },
  inlineMetrics: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 9,
  },
  inlineMetric: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '600',
  },
  inlineMetricValue: {
    color: colors.tealDark,
    fontWeight: '900',
  },
  miniAvatars: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  miniAvatarWrap: {
    borderWidth: 2,
    borderColor: colors.white,
    borderRadius: 18,
  },
  switcherChevron: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 5,
  },
  emptyPeopleBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeSortSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginBottom: 14,
    padding: 13,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  homeImportHero: {
    minHeight: 216,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 18,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  homeImportCopy: {
    flex: 1.25,
  },
  homeImportKicker: {
    color: colors.teal,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  homeImportHeroTitle: {
    color: colors.ink,
    fontSize: 25,
    lineHeight: 28,
    fontWeight: '900',
    letterSpacing: -0.6,
  },
  homeImportHeroText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 7,
    marginBottom: 13,
  },
  homeImportArt: {
    flex: 0.75,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 105,
  },
  homeImportDuckWrap: {
    width: 84,
    height: 84,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.yellow,
    borderWidth: 1.5,
    borderColor: colors.ink,
    zIndex: 2,
  },
  homeImportDuck: {
    width: 68,
    height: 68,
  },
  homeImportSparkle: {
    position: 'absolute',
    top: 0,
    right: 8,
  },
  homeImportPhotoCardOne: {
    position: 'absolute',
    width: 48,
    height: 54,
    borderRadius: 13,
    left: 0,
    bottom: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    transform: [{ rotate: '-11deg' }],
  },
  homeImportPhotoCardTwo: {
    position: 'absolute',
    width: 43,
    height: 49,
    borderRadius: 13,
    right: 0,
    bottom: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
    transform: [{ rotate: '10deg' }],
  },
  homeSortIcon: {
    width: 38,
    height: 38,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tealSoft,
  },
  homeSortEyebrow: {
    color: colors.teal,
    fontSize: 9,
    letterSpacing: 0.6,
    fontWeight: '900',
  },
  homeSortTitle: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '900',
    marginTop: 2,
  },
  homeSortMeta: {
    color: colors.muted,
    fontSize: 10,
    marginTop: 2,
  },
  privacyPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(238,248,245,.92)',
    marginBottom: 12,
  },
  privacyPillText: {
    color: colors.tealDark,
    fontSize: 11,
    fontWeight: '800',
  },
  statsCard: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 17,
    paddingHorizontal: 8,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 18,
  },
  stat: {
    alignItems: 'center',
    flex: 1,
  },
  statValue: {
    color: colors.ink,
    fontWeight: '900',
    fontSize: 20,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  statDivider: {
    height: 28,
    width: 1,
    backgroundColor: colors.line,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 25,
    marginBottom: 12,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 19,
    fontWeight: '900',
    letterSpacing: -0.35,
  },
  sectionAction: {
    color: colors.teal,
    fontSize: 12,
    fontWeight: '800',
  },
  sectionMeta: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  actionStrip: {
    gap: 10,
  },
  quickAction: {
    width: 105,
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderRadius: 18,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    shadowColor: colors.ink,
    shadowOpacity: 0.045,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  quickActionIcon: {
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: colors.tealSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 9,
  },
  quickActionText: {
    color: colors.ink,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  librarySearch: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 13,
    marginBottom: 10,
    borderRadius: 15,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  librarySearchInput: {
    flex: 1,
    color: colors.ink,
    fontSize: 13,
    paddingVertical: 10,
  },
  libraryFilters: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  batchToolbar: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 12,
  },
  batchCount: {
    flex: 1,
    color: colors.ink,
    fontSize: 12,
    fontWeight: '900',
  },
  batchDone: {
    color: colors.teal,
    fontSize: 12,
    fontWeight: '900',
  },
  importProgress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 12,
  },
  libraryFilter: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 13,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  libraryFilterActive: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  libraryFilterText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
  },
  libraryFilterTextActive: {
    color: colors.white,
  },
  libraryEmpty: {
    alignItems: 'center',
    paddingVertical: 44,
  },
  homePhotoRow: {
    gap: 8,
    marginBottom: 8,
  },
  homePhotoTile: {
    width: '31.5%',
    aspectRatio: 0.82,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.canvasDark,
  },
  homePhotoFavorite: {
    position: 'absolute',
    left: 6,
    top: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(18,48,58,.8)',
  },
  photoSelection: {
    position: 'absolute',
    left: 7,
    top: 7,
    width: 25,
    height: 25,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.teal,
    borderWidth: 2,
    borderColor: colors.white,
  },
  homePhotoScorePending: {
    backgroundColor: 'rgba(244,248,247,.9)',
  },
  homePhotoPressable: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  homePhotoImage: {
    width: '100%',
    height: '100%',
  },
  homePhotoScore: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 9,
    backgroundColor: 'rgba(18,48,58,.76)',
  },
  homePhotoScoreText: {
    color: colors.white,
    fontSize: 9,
    fontWeight: '900',
  },
  homePhotoScoreTextPending: {
    color: colors.ink,
  },
  homePhotoScoreFailed: {
    backgroundColor: 'rgba(156,60,50,.82)',
  },
  sortPrompt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E8DDAC',
    backgroundColor: colors.white,
    shadowColor: colors.ink,
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  sortPromptArt: {
    width: 66,
    height: 78,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  inlineError: {
    color: '#9C3C32',
    fontSize: 11,
    lineHeight: 16,
    marginTop: 10,
  },
  scanLine: {
    position: 'absolute',
    left: 10,
    right: 10,
    height: 2,
    borderRadius: 2,
    backgroundColor: colors.teal,
    top: 25,
  },
  sortPromptContent: {
    flex: 1,
  },
  statusTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusTagText: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.7,
    color: colors.tealDark,
  },
  sortPromptTitle: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '800',
    marginTop: 4,
  },
  sortPromptText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 3,
  },
  activityCard: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    paddingHorizontal: 14,
  },
  activityEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 15,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 14,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  activityIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityText: {
    flex: 1,
  },
  activityTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  activityMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  activityTime: {
    color: colors.muted,
    fontSize: 10,
  },
  pageIntro: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 16,
  },
  sortHero: {
    borderRadius: 24,
    padding: 20,
    marginBottom: 15,
  },
  sortHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  glowingOrb: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,201,60,.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,201,60,.38)',
  },
  localBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,.1)',
  },
  localBadgeText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  sortHeroTitle: {
    color: colors.white,
    fontWeight: '900',
    fontSize: 25,
    letterSpacing: -0.6,
    marginTop: 20,
  },
  sortHeroText: {
    color: 'rgba(255,255,255,.75)',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 7,
  },
  sortCard: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    borderRadius: 22,
  },
  recentSortCard: {
    marginBottom: 14,
    padding: 15,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  recentSortHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  recentSortTitle: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '900',
    marginTop: 3,
  },
  eventCodePill: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 13,
    backgroundColor: colors.yellowSoft,
    borderWidth: 1,
    borderColor: '#E8D17A',
  },
  eventCodePillText: {
    color: colors.ink,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  sortMetricGrid: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 13,
  },
  sortMetric: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: colors.canvas,
  },
  sortMetricValue: {
    color: colors.tealDark,
    fontSize: 15,
    fontWeight: '900',
  },
  sortMetricLabel: {
    color: colors.muted,
    fontSize: 9,
    marginTop: 2,
  },
  recentSortMeta: {
    color: colors.muted,
    fontSize: 10,
    marginTop: 10,
  },
  sortCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 13,
  },
  sortSourceMosaic: {
    height: 108,
    flexDirection: 'row',
    gap: 5,
    overflow: 'hidden',
    borderRadius: 12,
  },
  sortSourceImage: {
    flex: 1,
    height: '100%',
    borderRadius: 10,
  },
  sortEmptyPhotos: {
    height: 108,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: colors.canvasDark,
  },
  sortEmptyPhotosText: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 7,
  },
  cardEyebrow: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  sortCardTitle: {
    color: colors.ink,
    fontSize: 20,
    fontWeight: '900',
    marginTop: 3,
  },
  photoCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: colors.tealSoft,
  },
  photoCountText: {
    color: colors.teal,
    fontWeight: '800',
    fontSize: 12,
  },
  progressHeader: {
    marginTop: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressPhase: {
    color: colors.ink,
    fontWeight: '700',
    fontSize: 13,
  },
  progressPercent: {
    color: colors.teal,
    fontWeight: '900',
    fontSize: 13,
  },
  progressTrack: {
    marginTop: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.line,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.yellow,
    borderRadius: 4,
  },
  sortChecklist: {
    gap: 7,
    marginVertical: 15,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    color: colors.muted,
    fontSize: 12,
  },
  processCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
  },
  processRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    gap: 11,
  },
  processIcon: {
    width: 38,
    height: 38,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tealSoft,
  },
  processTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '800',
  },
  processText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 49,
    paddingHorizontal: 14,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.ink,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    marginBottom: 17,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  filterChipActive: {
    backgroundColor: colors.teal,
    borderColor: colors.teal,
  },
  filterChipText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  filterChipTextActive: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  peopleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  personTile: {
    width: '48.5%',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    paddingVertical: 18,
    paddingHorizontal: 8,
    shadowColor: colors.ink,
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,.9)',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  galleryHeroImage: {
    width: '100%',
    height: 470,
    borderRadius: 18,
    backgroundColor: colors.ink,
    marginBottom: 14,
  },
  avatarText: {
    color: colors.white,
    fontWeight: '900',
  },
  personName: {
    color: colors.ink,
    fontWeight: '800',
    fontSize: 14,
    marginTop: 10,
  },
  personCount: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  personMatch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 9,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 11,
    backgroundColor: colors.tealSoft,
  },
  personMatchText: {
    color: colors.teal,
    fontSize: 10,
    fontWeight: '800',
  },
  emptyState: {
    alignItems: 'center',
    paddingTop: 70,
  },
  emptyTitle: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: '800',
    marginTop: 12,
  },
  emptyText: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  albumIntroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  addRound: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.yellow,
    borderWidth: 1,
    borderColor: colors.ink,
  },
  featuredAlbum: {
    height: 220,
    borderRadius: 24,
    overflow: 'hidden',
    shadowColor: colors.ink,
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 7 },
    elevation: 5,
  },
  featuredAlbumImage: {
    width: '100%',
    height: '100%',
  },
  albumGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 110,
  },
  albumGradientContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    padding: 18,
  },
  featuredAlbumTitle: {
    color: colors.white,
    fontSize: 19,
    fontWeight: '900',
  },
  featuredAlbumMeta: {
    color: 'rgba(255,255,255,.7)',
    fontSize: 11,
    marginTop: 3,
  },
  rankedPhotoStrip: {
    gap: 10,
  },
  rankedPhotoTile: {
    width: 126,
    height: 150,
    overflow: 'hidden',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  rankedPhotoImage: {
    width: '100%',
    height: '100%',
  },
  rankedPhotoShade: {
    position: 'absolute',
    inset: 0,
    justifyContent: 'flex-end',
    alignItems: 'flex-start',
    padding: 9,
  },
  rankedPhotoScore: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(18,48,58,.78)',
  },
  rankedPhotoScoreText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '900',
  },
  whiteIconCircle: {
    width: 37,
    height: 37,
    borderRadius: 19,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  albumTile: {
    width: '47.9%',
    marginBottom: 3,
  },
  albumCover: {
    height: 125,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.canvasDark,
  },
  albumCoverImage: {
    width: '100%',
    height: '100%',
  },
  albumCoverPlaceholder: {
    width: '100%',
    height: '100%',
  },
  albumCoverPeople: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    flex: 1,
  },
  albumPersonOne: {
    width: 52,
    height: 78,
    borderRadius: 26,
    backgroundColor: 'rgba(18,48,58,.75)',
    transform: [{ rotate: '-8deg' }],
  },
  albumPersonTwo: {
    width: 56,
    height: 92,
    borderRadius: 28,
    marginLeft: -6,
    backgroundColor: 'rgba(31,111,120,.75)',
    transform: [{ rotate: '8deg' }],
  },
  albumPhotoCount: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-end',
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(18,48,58,.65)',
  },
  albumPhotoCountText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '800',
  },
  albumName: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 9,
  },
  albumMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  shareBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 24,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  shareBannerIcon: {
    width: 44,
    height: 44,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tealSoft,
  },
  shareBannerTitle: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '800',
  },
  shareBannerText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 3,
  },
  profileHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 22,
    padding: 17,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  profileEditAvatar: {
    alignItems: 'center',
    marginBottom: 18,
  },
  profileName: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: '900',
  },
  profileMeta: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  toolList: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    paddingHorizontal: 14,
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  toolIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.tealSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolTitle: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '800',
  },
  toolSubtitle: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  updateHero: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  updateChannelBadge: {
    backgroundColor: colors.tealSoft,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    marginBottom: 10,
  },
  updateBetaBadge: {
    backgroundColor: '#FFF1BC',
  },
  updateChannelBadgeText: {
    color: colors.tealDark,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  updateVersion: {
    color: colors.ink,
    fontSize: 28,
    fontWeight: '900',
  },
  updateCurrentVersion: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  updateNotesCard: {
    backgroundColor: colors.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 15,
  },
  updateNotes: {
    color: colors.ink,
    fontSize: 13,
    lineHeight: 20,
  },
  updateNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginTop: 12,
    padding: 13,
    borderRadius: 16,
    backgroundColor: colors.tealSoft,
  },
  updateNoticeText: {
    flex: 1,
    color: colors.tealDark,
    fontSize: 12,
    lineHeight: 18,
  },
  updateDisclaimer: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 10,
  },
  updateDownload: {
    marginVertical: 14,
  },
  syncCard: {
    borderRadius: 24,
    marginTop: 22,
    padding: 21,
  },
  syncIcon: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,201,60,.12)',
    marginBottom: 17,
  },
  syncCardTitle: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '900',
  },
  syncCardText: {
    color: 'rgba(255,255,255,.74)',
    fontSize: 12,
    lineHeight: 19,
    marginTop: 7,
  },
  bottomNavWrap: {
    marginHorizontal: 12,
    paddingTop: 4,
    backgroundColor: colors.canvas,
  },
  bottomNav: {
    height: 76,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,.97)',
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 8,
    shadowColor: colors.ink,
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    borderRadius: 18,
    overflow: 'hidden',
  },
  navItemContent: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 58,
    height: 64,
    borderRadius: 18,
    overflow: 'hidden',
  },
  navIcon: {
    width: 46,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
    marginBottom: 1,
  },
  navIconActive: {
    backgroundColor: colors.yellowSoft,
  },
  activeNavDot: {
    width: 14,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.teal,
    marginTop: 3,
  },
  activeNavDotHidden: {
    backgroundColor: 'transparent',
  },
  navLabel: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '600',
    marginTop: 3,
  },
  navLabelActive: {
    color: colors.ink,
    fontWeight: '900',
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(18,48,58,.52)',
  },
  sheetAnimated: {
    width: '100%',
    maxWidth: wideLayout ? 560 : '100%',
    maxHeight: '88%',
    alignSelf: 'center',
  },
  sheetAnimatedFull: {
    height: '88%',
  },
  sheet: {
    maxHeight: '100%',
    width: '100%',
    maxWidth: wideLayout ? 560 : '100%',
    alignSelf: 'center',
    backgroundColor: colors.canvas,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 20,
  },
  sheetScrollContent: {
    paddingBottom: 4,
  },
  sheetHandle: {
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.lineStrong,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 11,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },
  sheetTitle: {
    color: colors.ink,
    fontSize: 23,
    fontWeight: '900',
    letterSpacing: -0.6,
  },
  sheetSubtitle: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
    paddingRight: 8,
  },
  selectedEvent: {
    backgroundColor: colors.white,
    padding: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 14,
  },
  selectedEventInfo: {
    paddingTop: 12,
    paddingHorizontal: 3,
  },
  selectedEventTitle: {
    color: colors.ink,
    fontWeight: '900',
    fontSize: 16,
  },
  selectedEventMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  selectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: colors.tealSoft,
    marginTop: 10,
  },
  selectedPillText: {
    color: colors.tealDark,
    fontWeight: '800',
    fontSize: 10,
  },
  field: {
    marginBottom: 14,
  },
  fieldLabel: {
    color: colors.ink,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 7,
  },
  fieldInput: {
    minHeight: 49,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    color: colors.ink,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  fieldInputMultiline: {
    height: 90,
    textAlignVertical: 'top',
    paddingTop: 12,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 10,
  },
  uploadBox: {
    alignItems: 'center',
    paddingVertical: 24,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.teal,
    borderRadius: 18,
    marginBottom: 18,
    backgroundColor: colors.tealSoft,
  },
  uploadTitle: {
    color: colors.tealDark,
    fontSize: 14,
    fontWeight: '800',
    marginTop: 9,
  },
  uploadText: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  codeIcon: {
    width: 66,
    height: 66,
    borderRadius: 22,
    backgroundColor: colors.yellowSoft,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 20,
  },
  selfieRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    marginBottom: 14,
  },
  selfiePreview: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.tealSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selfieTitle: {
    color: colors.ink,
    fontWeight: '800',
    fontSize: 14,
  },
  selfieText: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 3,
  },
  uploadChoices: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  personSheetTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 15,
  },
  personSheetLabel: {
    color: colors.ink,
    fontSize: 17,
    fontWeight: '900',
  },
  personSheetText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  personTopActions: {
    flexDirection: 'row',
    gap: 7,
    marginTop: 10,
  },
  personTopAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  personTopActionText: {
    color: colors.tealDark,
    fontSize: 11,
    fontWeight: '800',
  },
  personActionPanel: {
    padding: 14,
    marginBottom: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  personActionButtons: {
    gap: 8,
  },
  personDangerIcon: {
    backgroundColor: '#FCE7E3',
  },
  personDangerText: {
    color: '#9C3C32',
  },
  personSelectionBar: {
    padding: 12,
    marginBottom: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.teal,
    backgroundColor: colors.tealSoft,
  },
  personSelectionText: {
    color: colors.tealDark,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 9,
  },
  personCorrectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  personPhotoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  personPhotoTile: {
    width: '31.8%',
    aspectRatio: 0.92,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.canvasDark,
  },
  personPhotoImage: {
    width: '100%',
    height: '100%',
  },
  personPhotosLoading: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 110,
    borderRadius: 18,
    backgroundColor: colors.canvasDark,
  },
  personPhotosLoadingText: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 7,
  },
  personTags: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 14,
  },
  personTag: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 13,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  personTagText: {
    color: colors.teal,
    fontSize: 11,
    fontWeight: '800',
  },
  groupCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 11,
    marginBottom: 12,
    overflow: 'hidden',
  },
  groupThumb: {
    height: 110,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupCardInfo: {
    padding: 10,
  },
  groupCardTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '900',
  },
  groupCardMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  groupAvatars: {
    flexDirection: 'row',
    marginTop: 11,
  },
  connectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  connectionAvatars: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  connectionStrength: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginTop: 7,
    overflow: 'hidden',
  },
  connectionStrengthFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: colors.teal,
  },
  connectionPicker: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  connectionPersonChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    paddingLeft: 7,
    paddingRight: 11,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  connectionPersonChipActive: {
    borderColor: colors.teal,
    backgroundColor: colors.tealSoft,
  },
  connectionPersonName: {
    maxWidth: 112,
    color: colors.ink,
    fontSize: 12,
    fontWeight: '700',
  },
  connectionPersonNameActive: {
    color: colors.tealDark,
    fontWeight: '900',
  },
  connectionPersonCheck: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.teal,
  },
  connectionModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  immersiveViewer: {
    flex: 1,
    backgroundColor: '#07181D',
  },
  immersiveViewerImage: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#07181D',
  },
  immersiveTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 52,
    paddingBottom: 18,
    backgroundColor: 'rgba(7,24,29,.76)',
  },
  immersiveTitle: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '800',
  },
  immersiveMeta: {
    color: 'rgba(255,255,255,.7)',
    fontSize: 11,
    marginTop: 3,
  },
  immersiveBottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 16,
    paddingBottom: 34,
    backgroundColor: 'rgba(7,24,29,.84)',
  },
  immersiveAction: {
    minWidth: 72,
    alignItems: 'center',
    gap: 6,
  },
  immersiveActionText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  personRoute: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  personRouteHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.canvas,
  },
  personRouteTitle: {
    flex: 1,
    color: colors.ink,
    fontSize: 17,
    fontWeight: '900',
    textAlign: 'center',
  },
  personRouteContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
  },
  notificationList: {
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  notificationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 15,
  },
  notificationEmpty: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 17,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  notificationEmptyText: {
    color: colors.teal,
    fontSize: 12,
    fontWeight: '800',
  },
  albumPreview: {
    marginBottom: 15,
    padding: 11,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 20,
    backgroundColor: colors.white,
  },
  albumPreviewBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: colors.teal,
  },
  albumPreviewBadgeText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '800',
  },
  albumModeList: {
    gap: 8,
    marginBottom: 14,
  },
  albumModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  albumModeRowActive: {
    borderColor: colors.teal,
    backgroundColor: colors.tealSoft,
  },
  albumModeCheck: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  albumModeCheckActive: {
    borderColor: colors.teal,
    backgroundColor: colors.teal,
  },
  albumSemanticNote: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    marginBottom: 12,
  },
  optionSubtitle: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 3,
  },
  galleryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  galleryTile: {
    width: '48.5%',
    aspectRatio: 0.92,
    borderRadius: 17,
    overflow: 'hidden',
    backgroundColor: colors.canvasDark,
  },
  albumEditGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  albumEditPhoto: {
    width: '31%',
    aspectRatio: 1,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  albumEditPhotoSelected: {
    borderColor: colors.teal,
  },
  galleryImage: {
    width: '100%',
    height: '100%',
  },
  galleryScore: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 11,
    backgroundColor: 'rgba(18,48,58,.82)',
  },
  galleryScoreText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '900',
  },
  sharePersonBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 18,
    backgroundColor: colors.tealSoft,
    marginBottom: 12,
  },
  shareLock: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sharePersonTitle: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '900',
  },
  sharePersonMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 14,
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: 10,
  },
  correctionPanel: {
    marginBottom: 10,
  },
  storageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
  },
  identityReviewRow: {
    paddingVertical: 14,
  },
  identityCandidateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  storageValue: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '800',
  },
  optionIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.canvas,
  },
  optionTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '800',
  },
  optionText: {
    color: colors.muted,
    fontSize: 10,
    marginTop: 2,
  },
  button: {
    minHeight: 50,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 16,
    paddingHorizontal: 16,
  },
  button_primary: {
    backgroundColor: colors.yellow,
    borderWidth: 1.5,
    borderColor: colors.ink,
  },
  button_secondary: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  button_quiet: {
    backgroundColor: 'transparent',
  },
  buttonText: {
    fontSize: 14,
    fontWeight: '900',
  },
  buttonText_primary: {
    color: colors.ink,
  },
  buttonText_secondary: {
    color: colors.teal,
  },
  buttonText_quiet: {
    color: colors.teal,
  },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: 340,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: colors.tealDark,
    shadowColor: colors.ink,
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 7,
  },
  toastText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.985 }],
  },
  disabled: {
    opacity: 0.55,
  },
});
