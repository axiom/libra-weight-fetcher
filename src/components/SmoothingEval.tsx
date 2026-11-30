import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
  onMount,
  onCleanup,
} from "solid-js";
import type { EChartsOption } from "echarts";
import { EChartsAutoSize } from "echarts-solid";
import { buildChartOptions, prepareChartData } from "../chartOptions";
import { targetWeightConfig } from "../config";
import { useTheme } from "../context/ThemeContext";
import rawWeights from "../weights.json";
import type { WeightEntry } from "../shared";
import { applyCandidate as applySmoothedCandidate } from "../smootherCandidates";
import {
  getScore,
  recordResult,
  getPresets,
  savePreset,
  deletePreset,
  applyCandidate,
  resetEval,
  scores,
  presets,
  candidates,
} from "../stores/evalStore";
import type { SmoothingCandidate } from "../smootherCandidates";

const rawWeightEntries = rawWeights satisfies WeightEntry[];

function randomDays(): number {
  return Math.floor(Math.random() * (3650 - 180 + 1)) + 180;
}

function getRecentEntries(
  offsetDays: number,
  dataLengthDays: number,
): WeightEntry[] {
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() - dataLengthDays - offsetDays);
  start.setHours(0, 0, 0, 0);
  const end = new Date(now);
  end.setDate(end.getDate() - offsetDays);
  end.setHours(0, 0, 0, 0);
  const startTime = start.getTime();
  const endTime = end.getTime();

  return rawWeightEntries.filter((e) => {
    const t = new Date(e.date).getTime();
    return t >= startTime && t <= endTime;
  });
}

function computeSmoothedData(
  entries: WeightEntry[],
  candidate: SmoothingCandidate,
): WeightEntry[] {
  return applySmoothedCandidate(entries, candidate);
}

export default function SmoothingEval() {
  let presetDialog: HTMLDialogElement | undefined;
  const presetTitleId = createUniqueId();
  const presetInputId = createUniqueId();
  const [currentMatch, setCurrentMatch] = createSignal<{
    a: SmoothingCandidate;
    b: SmoothingCandidate;
  } | null>(null);
  const [matchCount, setMatchCount] = createSignal(0);
  const [presetName, setPresetName] = createSignal("");
  const [showPresetModal, setShowPresetModal] =
    createSignal<SmoothingCandidate | null>(null);
  const [showLeaderboard, setShowLeaderboard] = createSignal(true);
  const [dateOffset, setDateOffset] = createSignal(0);
  const [dataLengthDays, setDataLengthDays] = createSignal(randomDays());
  const { resolvedTheme } = useTheme();

  const entries = createMemo(() =>
    getRecentEntries(dateOffset(), dataLengthDays()),
  );

  const candidateA = createMemo(() => currentMatch()?.a);
  const candidateB = createMemo(() => currentMatch()?.b);

  const dataA = createMemo(() => {
    const c = candidateA();
    if (!c) return [];
    return computeSmoothedData(entries(), c);
  });

  const dataB = createMemo(() => {
    const c = candidateB();
    if (!c) return [];
    return computeSmoothedData(entries(), c);
  });

  const optionA = createMemo((): EChartsOption | null => {
    const w = dataA();
    if (w.length === 0) return null;
    const data = prepareChartData(w);
    const firstDate = w[0]?.date ?? "";
    const latestDate = w.at(-1)?.date ?? "";
    const darkMode = resolvedTheme() === "dark";

    return buildChartOptions({
      data,
      firstDate,
      latestDate,
      endDate: null,
      dataDays: dataLengthDays(),
      darkMode,
      hideDataZoom: true,
      targetConfig: targetWeightConfig,
      showTargetLine: false,
      noTargetLine: true,
    }) as unknown as EChartsOption;
  });

  const optionB = createMemo((): EChartsOption | null => {
    const w = dataB();
    if (w.length === 0) return null;
    const data = prepareChartData(w);
    const firstDate = w[0]?.date ?? "";
    const latestDate = w.at(-1)?.date ?? "";
    const darkMode = resolvedTheme() === "dark";

    return buildChartOptions({
      data,
      firstDate,
      latestDate,
      endDate: null,
      dataDays: dataLengthDays(),
      darkMode,
      hideDataZoom: true,
      targetConfig: targetWeightConfig,
      showTargetLine: false,
      noTargetLine: true,
    }) as unknown as EChartsOption;
  });

  const getNextMatch = () => {
    const s = scores();
    const all = candidates();

    function totalMatchCount(id: string): number {
      const sc = s[id];
      if (!sc) return 0;
      return sc.wins + sc.losses + sc.draws;
    }

    function getDiversityScore(
      a: SmoothingCandidate,
      b: SmoothingCandidate,
    ): number {
      const leadA = a.chain[0];
      const leadB = b.chain[0];
      if (leadA !== leadB) return 3;
      if (a.chain.length !== b.chain.length || leadA === leadB) return 1;
      if (a.chain.length > 1 && b.chain.length > 1) {
        if (a.chain[1] !== b.chain[1]) return 2;
      }
      return 0.5;
    }

    // Fast-path: if any candidates have never played, pair two of them first
    // so every new candidate gets a match before general matchmaking kicks in.
    const unmatched = all.filter((c) => totalMatchCount(c.id) === 0);
    if (unmatched.length >= 2) {
      return { a: unmatched[0]!, b: unmatched[1]! };
    }

    let bestPair: { a: SmoothingCandidate; b: SmoothingCandidate } | null =
      null;
    let bestScore = -Infinity;

    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const totalMatches =
          totalMatchCount(all[i]!.id) + totalMatchCount(all[j]!.id);

        const diversity = getDiversityScore(all[i]!, all[j]!);
        const score = (1 / (totalMatches + 1)) * diversity;

        if (score > bestScore) {
          bestScore = score;
          bestPair = { a: all[i]!, b: all[j]! };
        }
      }
    }

    return bestPair;
  };

  const startMatch = () => {
    const next = getNextMatch();
    if (next) {
      setCurrentMatch(next);
      setMatchCount((c) => c + 1);
      setDateOffset((o) => (o + 30) % 365);
      setDataLengthDays(randomDays());
    }
  };

  const handleVote = (winner: "a" | "b" | "draw") => {
    const match = currentMatch();
    if (!match) return;

    recordResult(match.a.id, match.b.id, winner);
    startMatch();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (showPresetModal()) return;
    if (!currentMatch()) return;

    if (e.key === "a" || e.key === "A") {
      handleVote("a");
    } else if (e.key === "b" || e.key === "B") {
      handleVote("b");
    } else if (e.key === " ") {
      e.preventDefault();
      handleVote("draw");
    }
  };

  onMount(() => {
    window.addEventListener("keydown", handleKeyDown);
  });

  onCleanup(() => {
    window.removeEventListener("keydown", handleKeyDown);
  });

  const leaderboard = createMemo(() => {
    const s = scores();
    const all = candidates();
    return all
      .map((c) => ({
        candidate: c,
        score: getScore(c.id),
      }))
      .sort((a, b) => b.score.elo - a.score.elo);
  });

  const handleApply = (candidate: SmoothingCandidate) => {
    applyCandidate(candidate);
  };

  const handleSavePreset = () => {
    const c = showPresetModal();
    if (!c || !presetName().trim()) return;
    savePreset(presetName(), c.chain, c.options);
    setPresetName("");
    presetDialog?.close();
  };

  const handleReset = () => {
    if (confirm("Reset all evaluation scores?")) {
      resetEval();
      setCurrentMatch(null);
      setMatchCount(0);
    }
  };

  const totalMatches = createMemo(() => {
    const s = scores();
    let total = 0;
    for (const id of Object.keys(s)) {
      const sc = s[id];
      total += sc.wins + sc.losses + sc.draws;
    }
    return Math.floor(total / 2);
  });

  return (
    <div class="p-4 max-w-4xl mx-auto">
      <div class="flex items-center justify-between mb-4">
        <h1 class="text-2xl font-bold">Smoothing Evaluator</h1>
        <div class="flex gap-2">
          <button
            type="button"
            class="px-3 py-1 text-sm bg-gray-200 dark:bg-gray-700 rounded"
            onClick={() => setShowLeaderboard((p) => !p)}
          >
            {showLeaderboard() ? "Hide" : "Show"} Leaderboard
          </button>
          <button
            type="button"
            class="px-3 py-1 text-sm bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300 rounded"
            onClick={handleReset}
          >
            Reset
          </button>
        </div>
      </div>

      <Show when={!currentMatch()}>
        <div class="text-center py-8">
          <p class="mb-4 text-gray-600 dark:text-gray-400">
            Total matches: {totalMatches()}
          </p>
          <button
            type="button"
            class="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            onClick={startMatch}
          >
            Start Evaluation
          </button>
        </div>
      </Show>

      <Show when={currentMatch()}>
        <div class="mb-4 text-center">
          <p class="text-lg">
            Match {matchCount()} — Which smoothing looks better?
          </p>
          <p class="text-sm text-gray-500">
            {totalMatches()} total matches so far
          </p>
        </div>

        <div class="space-y-4 mb-6">
          <div class="border rounded p-2 h-[400px]">
            <Show when={optionA()}>
              {(opt) => (
                <EChartsAutoSize
                  option={opt()}
                  theme={resolvedTheme() === "dark" ? "dark" : "light"}
                />
              )}
            </Show>
          </div>

          <div class="border rounded p-2 h-[400px]">
            <Show when={optionB()}>
              {(opt) => (
                <EChartsAutoSize
                  option={opt()}
                  theme={resolvedTheme() === "dark" ? "dark" : "light"}
                />
              )}
            </Show>
          </div>
        </div>

        <div class="flex justify-center gap-4 mb-6">
          <button
            type="button"
            class="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            onClick={() => handleVote("a")}
          >
            ← A is better
          </button>
          <button
            type="button"
            class="px-6 py-3 bg-gray-400 text-white rounded-lg hover:bg-gray-500"
            onClick={() => handleVote("draw")}
          >
            Skip / Tie
          </button>
          <button
            type="button"
            class="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            onClick={() => handleVote("b")}
          >
            B is better →
          </button>
        </div>
      </Show>

      <Show when={showLeaderboard()}>
        <div class="mt-8">
          <h2 class="text-xl font-bold mb-4">Leaderboard</h2>
          <div class="overflow-x-auto">
            <table class="w-full text-sm">
              <thead>
                <tr class="border-b">
                  <th class="text-left p-2">#</th>
                  <th class="text-left p-2">Candidate</th>
                  <th class="text-right p-2">ELO</th>
                  <th class="text-right p-2">W</th>
                  <th class="text-right p-2">L</th>
                  <th class="text-right p-2">D</th>
                  <th class="text-right p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                <For each={leaderboard()}>
                  {({ candidate, score }, idx) => (
                    <tr class="hover:bg-gray-50 dark:hover:bg-gray-800">
                      <td class="p-2">{idx() + 1}</td>
                      <td class="p-2 font-medium">{candidate.label}</td>
                      <td class="p-2 text-right">{score.elo}</td>
                      <td class="p-2 text-right text-green-600">
                        {score.wins}
                      </td>
                      <td class="p-2 text-right text-red-600">
                        {score.losses}
                      </td>
                      <td class="p-2 text-right text-gray-500">
                        {score.draws}
                      </td>
                      <td class="p-2 text-right">
                        <button
                          type="button"
                          class="px-2 py-1 text-xs bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded mr-1"
                          onClick={() => handleApply(candidate)}
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          class="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 rounded"
                          onClick={() => {
                            setShowPresetModal(candidate);
                            presetDialog?.showModal();
                          }}
                        >
                          Save
                        </button>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </div>
      </Show>

      <Show when={presets().length > 0}>
        <div class="mt-8">
          <h2 class="text-xl font-bold mb-4">Saved Presets</h2>
          <div class="space-y-2">
            <For each={presets()}>
              {(preset) => (
                <div class="flex items-center justify-between p-3 border rounded bg-gray-50 dark:bg-gray-800">
                  <div>
                    <p class="font-medium">{preset.name}</p>
                    <p class="text-sm text-gray-500">
                      {preset.chain.join(" → ")}
                    </p>
                  </div>
                  <div class="flex gap-2">
                    <button
                      type="button"
                      class="px-3 py-1 text-sm bg-blue-600 text-white rounded"
                      onClick={() =>
                        applyCandidate({
                          id: "",
                          label: "",
                          chain: preset.chain,
                          options: preset.options,
                        })
                      }
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      class="px-3 py-1 text-sm bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300 rounded"
                      onClick={() => deletePreset(preset.createdAt)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>

      <dialog
        ref={presetDialog}
        aria-labelledby={presetTitleId}
        onClose={() => setShowPresetModal(null)}
        class="backdrop:bg-black/50 bg-white dark:bg-gray-800 text-[var(--color-text)] p-6 rounded-lg max-w-md w-[90vw] m-auto"
      >
        <h2 id={presetTitleId} class="text-lg font-bold mb-4">
          Save Preset
        </h2>
        <p class="mb-2 text-sm text-gray-600">
          Saving: {showPresetModal()?.label} (
          {showPresetModal()?.chain.join(" → ")})
        </p>
        <label for={presetInputId} class="block text-sm mb-1">
          Preset name
        </label>
        <input
          id={presetInputId}
          type="text"
          autofocus
          value={presetName()}
          onInput={(e) => setPresetName(e.currentTarget.value)}
          class="w-full px-3 py-2 border rounded mb-4 dark:bg-gray-700 dark:border-gray-600"
        />
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="px-4 py-2 bg-gray-200 dark:bg-gray-700 rounded"
            onClick={() => presetDialog?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            class="px-4 py-2 bg-blue-600 text-white rounded"
            onClick={handleSavePreset}
          >
            Save
          </button>
        </div>
      </dialog>
    </div>
  );
}
