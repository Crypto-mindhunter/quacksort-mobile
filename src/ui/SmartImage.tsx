import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, type ImageProps, StyleSheet } from 'react-native';
import { colors } from '../theme';

export function SmartImage({ style, ...props }: ImageProps) {
  const [loaded, setLoaded] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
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
  }, [pulse]);

  return (
    <>
      {!loaded ? <Animated.View style={[styles.skeleton, style, { opacity: pulse }]} /> : null}
      <Animated.Image
        {...props}
        style={[style, { opacity }]}
        onLoad={() => {
          setLoaded(true);
          Animated.timing(opacity, {
            toValue: 1,
            duration: 220,
            useNativeDriver: Platform.OS !== 'web',
          }).start();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  skeleton: {
    position: 'absolute',
    backgroundColor: colors.canvasDark,
  },
});
