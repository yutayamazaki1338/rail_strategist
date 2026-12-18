import stageOneScript from "../../../docs/assets/story/stage-01/ステージ1 (2).txt?raw";
import stageOneBoards from "../../../docs/assets/story/stage-01/ステージ1.boards (2).json?raw";
import stationBackground from "../../../docs/assets/story/stage-01/アッシュベリーコモンの駅舎.png?url";
import signalRoomBackground from "../../../docs/assets/story/stage-01/鉄道信号室.png?url";
import thomasPortrait from "../../../docs/assets/story/stage-01/トーマス・リード.png?url";
import mollyPortrait from "../../../docs/assets/story/stage-01/モリー・フィンチ.png?url";
import eleanorPortrait from "../../../docs/assets/story/stage-01/エレノア・ウォード.png?url";
import punctualityAtPlatformFour from "../../../docs/assets/story/stage-01/Punctuality_at_Platform_Four.mp3?url";
import theMannerlyTussle from "../../../docs/assets/story/stage-01/2The_Mannerly_Tussle.mp3?url";
import miscalculationOnPlatformFour from "../../../docs/assets/story/stage-01/3Miscalculation_on_Platform_Four.mp3?url";
import punctualPanic from "../../../docs/assets/story/stage-01/4Punctual_Panic.mp3?url";
import aVeryPoliteDelay from "../../../docs/assets/story/stage-01/5A_Very_Polite_Delay.mp3?url";

export const STORY_STAGES = [
  {
    id: "stage-01",
    title: "1.駅長就任！",
    scriptSource: stageOneScript,
    boardsSource: stageOneBoards,
    backgrounds: {
      アッシュベリーコモンの駅舎: stationBackground,
      鉄道信号室: signalRoomBackground,
    },
    portraits: {
      "トーマス・リード": thomasPortrait,
      "モリー・フィンチ": mollyPortrait,
      "エレノア・ウォード": eleanorPortrait,
    },
    bgm: {
      Punctuality_at_Platform_Four: punctualityAtPlatformFour,
      "2The_Mannerly_Tussle": theMannerlyTussle,
      "3Miscalculation_on_Platform_Four": miscalculationOnPlatformFour,
      "4Punctual_Panic": punctualPanic,
      "5A_Very_Polite_Delay": aVeryPoliteDelay,
    },
  },
] as const;
