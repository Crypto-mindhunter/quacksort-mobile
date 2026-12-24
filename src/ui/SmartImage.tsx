import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  Text,
  type ImageProps,
  StyleSheet,
  View,
} from 'react-native';
import { colors } from '../theme';

export function SmartImage({ style, ...props }: ImageProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0.45)).current;
  const sourceKey = JSON.stringify(props.source);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    opacity.setValue(0);
  }, [opacity, sourceKey]);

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

  useEffect(() => {
    if (loaded || failed || reduceMotion) return;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.82,
          duration: 760,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 760,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [failed, loaded, pulse, reduceMotion]);

  return (
    <View style={style}>
      {!loaded && !failed ? (
        <Animated.View
          style={[styles.skeleton, { opacity: reduceMotion ? 0.6 : pulse }]}
        />
      ) : null}
      {failed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry loading image"
          onPress={() => {
            setFailed(false);
            setLoaded(false);
            setRetry((current) => current + 1);
          }}
          style={styles.failed}
        >
          <Text style={styles.failedText}>Tap to retry</Text>
        </Pressable>
      ) : null}
      <Animated.Image
        {...props}
        key={`${sourceKey}-${retry}`}
        style={[StyleSheet.absoluteFill, { opacity }]}
        onLoad={() => {
          setLoaded(true);
          Animated.timing(opacity, {
            toValue: 1,
            duration: 220,
            useNativeDriver: Platform.OS !== 'web',
          }).start();
        }}
        onError={() => {
          setFailed(true);
          setLoaded(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  skeleton: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.canvasDark,
  },
  failed: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.canvasDark,
  },
  failedText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
  },
});
