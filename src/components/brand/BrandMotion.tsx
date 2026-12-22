import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';
import { brand } from '@/config/brand';
import { colors, motion } from '@/theme';

export function Reveal({ children, delay = 0, duration = motion.entrance, x = 0, y = 14, scale = 1, style, holdVisible = false, spring = false }: {
  children: ReactNode; delay?: number; duration?: number; x?: number; y?: number; scale?: number; style?: StyleProp<ViewStyle>; holdVisible?: boolean; spring?: boolean;
}) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    const animation = Animated.timing(progress, {
      delay, duration, toValue: 1, useNativeDriver: Platform.OS !== 'web',
      easing: spring ? Easing.out(Easing.back(0.65)) : Easing.out(Easing.cubic),
    });
    animation.start();
    return () => animation.stop();
  }, [progress, delay, duration, reduced, spring]);
  const tween = (from: number, to = 0) => progress.interpolate({ inputRange: [0,1], outputRange: [from,to] });
  return <Animated.View style={[style, !reduced && {
    opacity: holdVisible ? 1 : progress.interpolate({ inputRange: [0,0.52], outputRange: [0,1], extrapolate: 'clamp' }),
    transform: [{ translateX: tween(x) }, { translateY: tween(y) }, { scale: tween(scale,1) }],
  }]}>{children}</Animated.View>;
}

export function RisingMark({ size, inverse = false }: {size: number; inverse?: boolean}) {
  const { columns, base, viewBox } = brand.logo;
  return <View accessible={false} style={{width:size,height:size}}>
    {[...columns, null].map((path,i) => <Reveal key={i} delay={i*motion.stagger} duration={210} y={size/3} style={{position:'absolute'}}>
      <Svg width={size} height={size} viewBox={`0 0 ${viewBox} ${viewBox}`}>
        {path ? <Path d={path} fill={inverse ? colors.onPrimary : colors.primary}/> :
          <Rect {...base} fill={inverse ? colors.accent : colors.secondary}/>}
      </Svg>
    </Reveal>)}
  </View>;
}

const waves = [
  'M0 56 C110 108 170 -10 330 16 S420 50 480 32 V160 H0Z',
  'M0 92 C126 4 204 155 322 68 S440 68 480 62 V160 H0Z',
  'M0 68 C95 10 185 134 306 90 S420 76 480 83 V160 H0Z',
];
export function Ribbons({ delay=0, soft=false, height=120, footer=false }: {delay?:number;soft?:boolean;height?:number;footer?:boolean}) {
  const fills = soft ? [colors.mintSoft,colors.mint,colors.mintBorder] : footer ?
    [colors.mint,colors.secondary,colors.primaryDeep] : [colors.secondary,colors.primary,colors.accent];
  return <View pointerEvents="none" style={{position:'absolute',left:0,right:0,bottom:-1,height,overflow:'hidden'}}>
    {waves.map((path,i) => <Reveal key={path} delay={delay+i*70} duration={480} x={i===1 ? -54 : 40} y={height*(0.55+i*0.12)}
      style={{position:'absolute',top:0,bottom:0,left:'-8%',right:'-8%'}}>
      <Svg width="100%" height="100%" viewBox="0 0 480 140" preserveAspectRatio="none">
        <Path d={path} fill={fills[i]} opacity={soft ? 0.56 : 1}/>
      </Svg>
    </Reveal>)}
  </View>;
}
