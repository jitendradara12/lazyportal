import { usePersistentState } from "./usePersistentState.ts";

export const DEFAULT_ATTENDANCE_TARGETS = [70, 80, 90] as const;

export function parseAttendanceTargetChoices(values: readonly string[]): [number, number, number] | null {
  if (values.length !== 3) return null;
  const nums = values.map((v) => (/^\d{1,2}$/.test(v.trim()) ? Number(v) : 0));
  if (nums.some((n) => n < 1 || n > 99) || new Set(nums).size !== 3) return null;
  nums.sort((a, b) => a - b);
  return [nums[0], nums[1], nums[2]];
}

// Read each preference once per owner. The sheet can still experiment
// with a local target without changing the overview's saved selection.
export function useAttendanceTargets() {
  const [choices, setChoices] = usePersistentState("attendance.targets", DEFAULT_ATTENDANCE_TARGETS.join(","));
  const [selected, setSelected] = usePersistentState("attendance.default_target", String(DEFAULT_ATTENDANCE_TARGETS[0]));
  const targets: readonly number[] = (choices && parseAttendanceTargetChoices(choices.split(","))) || DEFAULT_ATTENDANCE_TARGETS;
  const parsed = Number(selected);
  const defaultTarget = targets.includes(parsed) ? parsed : targets[0];

  function setDefaultTarget(target: number) {
    setSelected(String(target));
  }

  function saveTargets(sorted: [number, number, number]) {
    setChoices(sorted.join(","));
    // Retain the selected percentage if possible, otherwise its position.
    if (!sorted.includes(defaultTarget)) setDefaultTarget(sorted[targets.indexOf(defaultTarget)]);
  }

  return { targets, defaultTarget, setDefaultTarget, saveTargets };
}
