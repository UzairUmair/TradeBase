import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { colors } from '@/theme';
import { Reveal } from './BrandMotion';

export type SceneName = 'customers'|'shop'|'invoices'|'quote'|'products'|'lock'|'mail';
const {primary:p, primaryDeep:d, secondary:j, accent:a, surface:w, mint:m} = colors;
const tiles = {
  customers: <>{[0,1].map(i=><G key={i} transform={`translate(${24+i*21} ${24+i*23}) rotate(-6)`}>
    <Rect width="76" height="46" rx="8" fill={i?p:a}/>
    <Circle cx="19" cy="16" r="6" fill={w}/>
    <Path fill={w} d="M8 34Q9 24 19 24T30 34Z"/>
    <Path d="M39 17H64M39 26H55" stroke={i?a:p} strokeWidth="5" strokeLinecap="round"/>
  </G>)}</>,
  shop: <G stroke={d} strokeWidth="1.6" strokeLinejoin="round">
    <Rect x="34" y="40" width="82" height="55" rx="3" fill={a}/>
    <Path d="M43 94V56H62V94M69 56H106V79H69Z" fill={w}/>
    <Path d="M72 78L94 57H103L81 78" fill={m} stroke="none"/>
    <Rect x="33" y="25" width="84" height="6" rx="3" fill={p}/>
    {[0,1,2,3,4].map(i=><Path key={i} d={`M${35+i*16} 31h16l${(i-1)*4} 13a10 9 0 0 1 -20 0Z`} fill={i%2?w:j}/>)}
    <Path d="M99 81L113 74L131 80V97L116 104L99 98Z" fill={w}/>
    <Path d="M116 88L131 80V97L116 104Z" fill={j}/>
  </G>,
  products: <>
    <Path d="M29 49L75 34L121 49V88L75 103L29 88Z" fill={j}/>
    <Path d="M75 65L121 49V88L75 103Z" fill={p}/>
    <Path d="M29 49L75 34L121 49L75 66Z" fill={d}/>
    <Path d="M29 49L75 66L61 81L14 64ZM121 49L75 66L90 81L136 64Z" fill={a}/>
    <Path d="M47 9L64 17L65 29L52 34L37 21Z" fill={p}/><Circle cx="55" cy="23" r="3" fill={w}/>
    <Path d="M82 19L91 10L104 14L109 26L99 34L86 31Z" fill={m} stroke={p} strokeWidth="2"/>
  </>,
  invoices: <G transform="translate(12 0) skewX(-9)">
    <Path d="M54 18H102Q119 18 117 44H86V86H53Z" fill={j} stroke={d} strokeWidth="2"/>
    <Path d="M32 96V36Q32 18 50 18H104Q94 20 94 33V96L86 91L78 96L70 91L62 96L54 91L46 96L39 91Z" fill={w} stroke={d} strokeWidth="2"/>
    <Path d="M46 54H80M46 62H73M46 70H65" stroke={d} strokeWidth="2"/>
    <Path d="M55 44V39M63 44V35M71 44V30M65 82H82" stroke={p} strokeWidth="5"/>
  </G>,
  quote: <G stroke={d} strokeWidth="2">
    <Rect x="33" y="18" width="68" height="80" rx="8" fill={a} transform="rotate(-10 67 58)" stroke="none"/>
    <Rect x="43" y="21" width="68" height="78" rx="8" fill={w}/>
    <Path d="M55 40H96M55 51H96M55 62H83"/><Rect x="55" y="76" width="26" height="10" rx="3" fill={p} stroke="none"/>
    <Path d="M91 80L94 65L121 29Q128 24 132 36L105 73Z" fill={a}/>
  </G>,
  lock: <>
    <Path d="M53 50V34A22 22 0 0 1 97 34V50" stroke={d} strokeWidth="10" fill="none"/>
    <Rect x="39" y="40" width="72" height="56" rx="9" fill={p}/>
    <Path d="M41 44L75 81L108 44" fill={j}/><Circle cx="75" cy="64" r="7" fill={d}/>
    <Path d="M75 64V80" stroke={d} strokeWidth="7"/>
    <Path d="M116 69L88 97H101V91H109V85L123 74" fill={a}/><Circle cx="119" cy="69" r="12" fill={a}/><Circle cx="122" cy="66" r="4" fill={w}/>
  </>,
  mail: <>
    <Path d="M27 49L75 11L123 49V93H27Z" fill={p}/>
    <Rect x="41" y="25" width="68" height="59" rx="6" fill={w}/>
    <Path d="M62 54V46M74 54V40M86 54V34" stroke={p} strokeWidth="8"/>
    <Path d="M27 49L76 76L123 49V95H27Z" fill={j}/><Path d="M27 95L75 66L123 95Z" fill={p}/>
    <Ellipse cx="75" cy="61" rx="71" ry="19" transform="rotate(-17 75 61)" stroke={a} fill="none"/>
  </>,
};

export function SceneArt({kind,size=194}:{kind:SceneName;size?:number}) {
  return <Reveal scale={0.88} spring style={{alignSelf:'center',width:size,maxWidth:'100%',aspectRatio:150/112}}>
    <Svg viewBox="0 0 150 112" width="100%" height="100%" accessible={false}>
      <Path d="M17 46C34 19 57 32 76 14S143 16 136 60S89 100 56 98S0 74 17 46" fill={colors.mintSoft}/>
      <Ellipse cx="75" cy="99" rx="54" ry="5" fill={m}/>
      <Path d="M22 16Q22 23 29 23Q22 23 22 30Q22 23 15 23Q22 23 22 16M126 5L131 11L126 17L121 11Z" fill={j}/>
      {tiles[kind]}
    </Svg>
  </Reveal>;
}
