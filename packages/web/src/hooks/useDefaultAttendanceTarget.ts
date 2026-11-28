import { usePersistentState } from "./usePersistentState.ts";

export const DEFAULT_ATTENDANCE_TARGETS = [70, 80, 90] as const;

export function parseAttendanceTargetChoices(values: readonly string[]): [number, number, number] | null {
  if (values.length !== 3) return null;
  const nums = values.map((v) => (/^\d{1,2}$/.test(v.trim()) ? Number(v) : 0));
  if (nums.some((n) => n < 1 || n > 99) || new Set(nums).size !== 3) return null;
  nums.sort((a, b) => a - b);
  return [nums[0], nums[1], nums[2]];
}

export function useAttendanceTargets(): [[number, number, number], (targets: readonly [number, number, number]) => void] {
  const [stored, setStored] = usePersistentState("attendance.targets", DEFAULT_ATTENDANCE_TARGETS.join(","));
  const targets = (stored && parseAttendanceTargetChoices(stored.split(","))) || [...DEFAULT_ATTENDANCE_TARGETS];
  return [targets, (next) => setStored([...next].sort((a, b) => a - b).join(","))];
}

export function useDefaultAttendanceTarget(): [number, (target: number) => void] {
  const [targets] = useAttendanceTargets();
  const [stored, setStored] = usePersistentState("attendance.default_target", String(DEFAULT_ATTENDANCE_TARGETS[0]));
  const parsed = Number(stored);
  return [targets.includes(parsed) ? parsed : targets[0], (next) => setStored(String(next))];
}
