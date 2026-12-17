import { createInitialSampleBoardState, NODE_IDS, STATION_IDS, TRAIN_IDS } from "../../shared/fixtures/sampleBoardState";
import type { GameState } from "../../shared/types/game";
import { createEmptyCompanyDecks, createEmptyPassengerCounts } from "../../shared/types/passenger";
import { createStoredControl } from "../../shared/types/train";

export const TUTORIAL_STAGES = [
  {
    id: "movement",
    title: "進行と停止",
    instruction: "青線の列車をクリックして停止にし、ターンを進めてください。次のターンで進行に戻すと、列車が1ブロック進みます。",
  },
  {
    id: "switching",
    title: "待避線と折り返し",
    instruction: "列車を2回クリックして、ベクスリーフォードの青線待避線へ進めてください。次のターンで緑線の待避線へ折り返します。",
  },
  {
    id: "passengers",
    title: "乗客の回収",
    instruction: "ウィスターブルヒースの緑線の列車を停止にして、ターンを進めてください。待っている緑の乗客が回収されます。",
  },
  {
    id: "dispatch",
    title: "車両基地からの出庫",
    instruction: "車両基地の緑線か青線の出庫ボタンを押して予約してください。ターンを進めると、基地の1編成が予約した方向に出庫します。",
  },
  {
    id: "blocked",
    title: "閉塞と減点",
    instruction: "停止中の列車が後続の進路をふさいでいます。警告が出た状態でターンを進めると閉塞で減点されます。やり直して、先行列車を進行にした場合と比べてください。",
  },
] as const;

export type TutorialStage = (typeof TUTORIAL_STAGES)[number];

export function createTutorialState(stage: TutorialStage["id"]): GameState {
  const state = createInitialSampleBoardState();
  const running = state.trains[TRAIN_IDS.running];
  const atStation = state.trains[TRAIN_IDS.atStation];
  const inDepot = state.trains[TRAIN_IDS.inDepot];
  const depot = state.board.nodes[NODE_IDS.depot];
  const wister = state.board.stations[STATION_IDS.wisterbullHeath];
  if (!running || !atStation || !inDepot || !wister || depot?.kind !== "facility" || depot.facilityKind !== "depot") {
    throw new Error("チュートリアルの初期配置に必要な列車・駅・車両基地がありません。");
  }

  state.turnState.totalTurns = 2;
  state.turnState.timer.phase = "operation";
  state.decks.A = createEmptyCompanyDecks();
  for (const station of Object.values(state.board.stations)) {
    station.waiting = createEmptyPassengerCounts();
  }
  if (stage !== "dispatch") depot.storedTrainIds = [];

  switch (stage) {
    case "movement":
      state.trains = { [running.id]: running };
      break;
    case "switching":
      running.placement = { where: "block", blockId: NODE_IDS.wbBlue2 };
      state.trains = { [running.id]: running };
      break;
    case "passengers":
      wister.waiting.green = 1;
      state.trains = { [atStation.id]: atStation };
      break;
    case "dispatch":
      state.trains = { [inDepot.id]: inDepot };
      break;
    case "blocked":
      atStation.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
      atStation.control = createStoredControl();
      state.trains = { [running.id]: running, [atStation.id]: atStation };
      break;
  }

  return state;
}
