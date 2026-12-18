/**
 * 景観と建物の共通 SVG 部品（docs/21 4.1章）。
 *
 * どの部品も 100×100 の正規化した座標で描き、指定の矩形に引き伸ばす。描画専用で、状態・乱数・画像読み込みを持たない。
 * 色は BoardCanvas.css の `bc-scn__*` クラスで指定し、パレットは `bc-scn--pal-*` で切り替える。
 */

import type { ReactNode } from "react";
import type { Rect } from "./boardLayout";
import type { SceneryPalette, SceneryPartKind } from "./boardSceneryProfiles";

/** 正規化した座標（0〜100）を矩形に合わせる。 */
function Frame({ x, y, w, h, className, children }: Rect & { className: string; children: ReactNode }) {
  return (
    <g className={className} transform={`translate(${x} ${y}) scale(${w / 100} ${h / 100})`} pointerEvents="none">
      {children}
    </g>
  );
}

function Windows({ y, xs, h = 16 }: { y: number; xs: number[]; h?: number }) {
  return (
    <>
      {xs.map((x) => (
        <rect key={x} x={x} y={y} width={12} height={h} className="bc-scn__window" />
      ))}
    </>
  );
}

/** 切妻屋根の建物。eave は軒の高さ。 */
function Gabled({ eave, windows }: { eave: number; windows: number[] }) {
  return (
    <>
      <rect x={10} y={eave} width={80} height={100 - eave} className="bc-scn__wall" />
      <path d={`M 2 ${eave} L 50 4 L 98 ${eave} Z`} className="bc-scn__roof" />
      <Windows y={eave + 10} xs={windows} />
      <rect x={43} y={72} width={14} height={28} className="bc-scn__door" />
    </>
  );
}

function Tree({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x={-5} y={20} width={10} height={22} className="bc-scn__trunk" />
      <circle cy={0} r={28} className="bc-scn__leaf" />
      <circle cx={-10} cy={-8} r={12} className="bc-scn__leaf-light" />
    </g>
  );
}

function art(kind: SceneryPartKind): ReactNode {
  switch (kind) {
    case "house":
      return <Gabled eave={46} windows={[20, 68]} />;
    case "brickHouse":
      return (
        <>
          <rect x={66} y={6} width={12} height={28} className="bc-scn__chimney" />
          <rect x={8} y={32} width={84} height={68} className="bc-scn__brick" />
          <path d="M 2 34 L 24 12 H 76 L 98 34 Z" className="bc-scn__roof" />
          <Windows y={42} xs={[20, 44, 68]} />
          <Windows y={72} xs={[20, 68]} />
          <rect x={44} y={70} width={12} height={30} className="bc-scn__door" />
        </>
      );
    case "oldHouse":
      return (
        <>
          <Gabled eave={50} windows={[18, 70]} />
          <path d="M 10 50 L 40 100 M 90 50 L 60 100 M 10 70 H 90" className="bc-scn__timber" />
        </>
      );
    case "shop":
      return (
        <>
          <rect x={6} y={22} width={88} height={78} className="bc-scn__wall" />
          <rect x={2} y={12} width={96} height={12} className="bc-scn__roof" />
          <Windows y={30} xs={[18, 44, 70]} />
          <path d="M 6 54 H 94 L 98 68 H 2 Z" className="bc-scn__awning" />
          <rect x={14} y={72} width={44} height={24} className="bc-scn__window" />
          <rect x={68} y={72} width={16} height={28} className="bc-scn__door" />
        </>
      );
    case "commercial":
      return (
        <>
          <rect x={6} y={10} width={88} height={90} className="bc-scn__brick" />
          <rect x={2} y={4} width={96} height={8} className="bc-scn__roof" />
          {[18, 38, 58].map((y) => (
            <Windows key={y} y={y} h={12} xs={[16, 44, 72]} />
          ))}
          <rect x={40} y={78} width={20} height={22} className="bc-scn__door" />
        </>
      );
    case "warehouse":
      return (
        <>
          <rect x={4} y={36} width={92} height={64} className="bc-scn__brick" />
          <path d="M 2 38 Q 50 -4 98 38 Z" className="bc-scn__roof" />
          <rect x={34} y={56} width={32} height={44} className="bc-scn__door" />
          <path d="M 34 56 L 66 100 M 66 56 L 34 100" className="bc-scn__timber" />
          <Windows y={52} h={12} xs={[12, 76]} />
        </>
      );
    case "farmhouse":
      return (
        <>
          <rect x={4} y={46} width={58} height={54} className="bc-scn__wall" />
          <path d="M 0 48 L 33 14 L 66 48 Z" className="bc-scn__roof" />
          <Windows y={58} xs={[12, 42]} />
          <rect x={62} y={58} width={34} height={42} className="bc-scn__brick" />
          <path d="M 60 60 L 79 40 L 98 60 Z" className="bc-scn__roof" />
          <rect x={72} y={74} width={14} height={26} className="bc-scn__door" />
        </>
      );
    case "tree":
      return <Tree x={50} y={38} s={1.3} />;
    case "forest":
      return (
        <>
          <Tree x={24} y={40} s={0.85} />
          <Tree x={76} y={36} s={0.85} />
          <Tree x={50} y={56} s={1} />
        </>
      );
    case "hill":
      return (
        <>
          <path d="M 0 100 Q 30 0 62 100 Z" className="bc-scn__hill" />
          <path d="M 34 100 Q 68 26 100 100 Z" className="bc-scn__hill-near" />
        </>
      );
    case "field":
      return (
        <>
          <path d="M 8 6 H 100 L 92 94 H 0 Z" className="bc-scn__field" />
          <path d="M 7 24 H 98 M 5 42 H 97 M 4 60 H 95 M 2 78 H 94" className="bc-scn__furrow" />
        </>
      );
    case "meadow":
      return (
        <>
          <ellipse cx={50} cy={50} rx={50} ry={46} className="bc-scn__meadow" />
          <path d="M 22 40 l 3 -9 l 3 9 M 60 68 l 3 -9 l 3 9 M 74 34 l 3 -9 l 3 9" className="bc-scn__grass" />
        </>
      );
    case "road":
      return (
        <>
          <rect width={100} height={100} className="bc-scn__road" />
          <path d="M 0 50 H 100" className="bc-scn__road-mark" />
        </>
      );
    case "crossroad":
      return (
        <>
          <rect y={38} width={100} height={24} className="bc-scn__road" />
          <rect x={43} width={14} height={100} className="bc-scn__road" />
          <path d="M 0 50 H 40 M 60 50 H 100 M 50 0 V 36 M 50 64 V 100" className="bc-scn__road-mark" />
        </>
      );
    case "water":
      return (
        <>
          <rect width={100} height={100} className="bc-scn__water" />
          <path d="M 8 30 q 2 -12 4 0 t 4 0 M 40 68 q 2 -12 4 0 t 4 0 M 76 40 q 2 -12 4 0 t 4 0" className="bc-scn__wave" />
        </>
      );
    case "coastline":
      return (
        <path d="M 0 0 H 100 V 55 Q 90 100 80 60 Q 70 30 60 70 Q 50 100 40 60 Q 30 30 20 70 Q 10 100 0 60 Z" className="bc-scn__sand" />
      );
    case "pier":
      return (
        <>
          <path d="M 18 30 V 100 M 34 30 V 100 M 12 62 H 40" className="bc-scn__timber" />
          <rect x={14} y={0} width={24} height={86} className="bc-scn__wood" />
          <path d="M 14 14 H 38 M 14 30 H 38 M 14 46 H 38 M 14 62 H 38" className="bc-scn__furrow" />
          <path d="M 56 70 H 96 L 86 88 H 64 Z" className="bc-scn__wood" />
          <path d="M 74 70 V 34 L 92 62 Z" className="bc-scn__wall" />
        </>
      );
    case "river":
      return (
        <>
          <path d="M 22 0 H 74 C 58 30 96 60 80 100 H 28 C 46 62 6 34 22 0 Z" className="bc-scn__water" />
          <path d="M 40 22 q 4 -5 8 0 t 8 0 M 46 78 q 4 -5 8 0 t 8 0" className="bc-scn__wave" />
        </>
      );
    case "stoneBridge":
      return (
        <>
          <path
            d="M 0 30 H 100 V 90 H 90 Q 80 44 68 90 H 62 Q 50 44 38 90 H 32 Q 20 44 10 90 H 0 Z"
            className="bc-scn__stone"
          />
          <rect y={18} width={100} height={14} className="bc-scn__stone-cap" />
        </>
      );
  }
}

/** 景観の部品1つ。 */
export function SceneryArt({ kind, palette, ...rect }: Rect & { kind: SceneryPartKind; palette: SceneryPalette }) {
  return (
    <Frame {...rect} className={`bc-scn bc-scn--${kind} bc-scn--pal-${palette}`}>
      {art(kind)}
    </Frame>
  );
}

/** 駅舎。主要駅は中央に時計塔と両翼、中間駅は小さな平屋。 */
export function StationHouse({ major, ...rect }: Rect & { major: boolean }) {
  return (
    <Frame {...rect} className={`bc-scn bc-scn--station-house bc-scn--pal-${major ? "brick" : "stone"}`}>
      {major ? (
        <>
          <rect x={4} y={46} width={92} height={54} className="bc-scn__brick" />
          <path d="M 0 48 L 10 30 H 90 L 100 48 Z" className="bc-scn__roof" />
          <rect x={38} y={18} width={24} height={82} className="bc-scn__wall" />
          <path d="M 35 20 L 50 0 L 65 20 Z" className="bc-scn__roof" />
          <circle cx={50} cy={34} r={7} className="bc-scn__clock" />
          <Windows y={60} h={22} xs={[10, 24, 64, 78]} />
          <rect x={43} y={66} width={14} height={34} className="bc-scn__door" />
        </>
      ) : (
        <Gabled eave={48} windows={[20, 68]} />
      )}
    </Frame>
  );
}

export type FacilityArtKind = "depot" | "port" | "mountain" | "garage";

/** 特殊拠点の建物（車両基地の機関庫、港湾・山岳の倉庫、終点車庫）。 */
export function FacilityArt({ kind, ...rect }: Rect & { kind: FacilityArtKind }) {
  const palette: SceneryPalette = kind === "port" ? "sea" : kind === "mountain" ? "earth" : "brick";
  return (
    <Frame {...rect} className={`bc-scn bc-scn--facility-${kind} bc-scn--pal-${palette}`}>
      {kind === "depot" && (
        <>
          <rect x={4} y={34} width={92} height={66} className="bc-scn__brick" />
          <path d="M 0 36 L 25 10 L 50 36 L 75 10 L 100 36 Z" className="bc-scn__roof" />
          <path d="M 14 100 V 68 Q 28 46 42 68 V 100 Z M 58 100 V 68 Q 72 46 86 68 V 100 Z" className="bc-scn__door" />
        </>
      )}
      {kind === "port" && (
        <>
          <rect x={2} y={38} width={70} height={62} className="bc-scn__wall" />
          <path d="M 0 40 L 37 12 L 74 40 Z" className="bc-scn__roof" />
          <rect x={24} y={62} width={28} height={38} className="bc-scn__door" />
          <path d="M 84 100 V 8 L 100 34 M 84 8 L 70 26" className="bc-scn__timber" />
          <rect x={92} y={34} width={8} height={14} className="bc-scn__wood" />
        </>
      )}
      {kind === "mountain" && (
        <>
          <path d="M 0 100 L 34 8 L 68 100 Z" className="bc-scn__hill-near" />
          <rect x={36} y={54} width={60} height={46} className="bc-scn__wood" />
          <path d="M 30 56 L 66 32 L 100 56 Z" className="bc-scn__roof" />
          <rect x={56} y={72} width={20} height={28} className="bc-scn__door" />
        </>
      )}
      {kind === "garage" && (
        <>
          <rect x={6} y={36} width={88} height={64} className="bc-scn__brick" />
          <path d="M 0 38 Q 50 -6 100 38 Z" className="bc-scn__roof" />
          <path d="M 24 100 V 66 Q 50 34 76 66 V 100 Z" className="bc-scn__door" />
        </>
      )}
    </Frame>
  );
}
