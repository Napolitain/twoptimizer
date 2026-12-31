export type StopMode = 'manual' | 'seconds' | 'minutes' | 'gap';
export interface SearchPolicy {
    mode: StopMode | null;
    seconds: number | undefined;
    minutes: number | undefined;
    gap: number | undefined;
}
export function defaultPolicy(): SearchPolicy {
    return { mode: null, seconds: 20, minutes: 1, gap: 5 };
}

export function stopMode(policy: SearchPolicy, count: number): StopMode {
    return policy.mode ?? (count > 1 ? 'seconds' : 'manual');
}
export function stopLabel(policy: SearchPolicy, mode: StopMode) {
    if (mode === 'manual') return 'Until stopped or proven';
    const value = policy[mode];
    if (value === undefined) return 'Enter a limit';
    if (mode === 'gap') return `Target gap ≤ ${String(value)}%`;
    return `${String(value)} ${mode === 'seconds' ? 's' : 'min'} per search`;
}
export function limits(policy: SearchPolicy, mode: StopMode) {
    if (mode === 'manual') return { seconds: null, targetGap: null };
    const value = policy[mode];
    if (value === undefined || !Number.isFinite(value) || value < 0)
        throw Error('Enter a nonnegative search limit');
    if (mode === 'gap') return { seconds: null, targetGap: value };
    const seconds = mode === 'minutes' ? value * 60 : value;
    if (seconds < 0.001 || !Number.isFinite(seconds)) throw Error('Check the time limit');
    return { seconds, targetGap: null };
}

export interface Outcome {
    status: string;
    values: number[];
    objective: number;
    bound: number | null;
}
export function gapPercent(income: number, bound: number) {
    return (100 * Math.max(0, bound - income)) / Math.max(Math.abs(income), 1e-9);
}
export function formatGap(percent: number | null) {
    if (percent === null) return '—';
    if (percent > 0 && percent < 0.01) return '<0.01%';
    return percent.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
}

// Both solvers may report OPTIMAL when a nonzero tolerance is satisfied.
// All objectives are integral in solver units. Keep open bounds out of the proof cache.
export function classify(out: Outcome, targetGap: number | null): Outcome {
    if (out.status !== 'OPTIMAL') return out;
    if (out.bound === null) return targetGap ? { ...out, status: 'FEASIBLE' } : out;
    if (out.bound < out.objective - 1e-5) throw Error('Inconsistent upper bound');
    if (out.bound > out.objective + 1e-5) return { ...out, status: 'FEASIBLE' };
    return { ...out, bound: out.objective };
}

export function satisfies(out: Outcome, targetGap: number | null) {
    if (out.status === 'OPTIMAL') return true;
    return (
        out.status === 'FEASIBLE' &&
        targetGap !== null &&
        targetGap > 0 &&
        out.bound !== null &&
        gapPercent(out.objective, out.bound) <= targetGap
    );
}

// A new search may improve just the upper bound. Retain the strongest verified pair.
export function combine(prior: Outcome, out: Outcome): Outcome {
    if (out.status === 'UNKNOWN') return prior;
    if (out.status === 'INFEASIBLE') throw Error('Result conflicts with a verified layout');
    const best = out.objective < prior.objective ? prior : out;
    const limit = Math.min(prior.bound ?? Infinity, out.bound ?? Infinity);
    return { ...best, bound: Number.isFinite(limit) ? limit : null };
}

export function stopReason(
    out: Outcome,
    seconds: number | null,
    targetGap: number | null,
    interrupted: boolean,
) {
    if (out.status === 'OPTIMAL') return 'optimal';
    if (out.status === 'INFEASIBLE') return 'infeasible';
    if (interrupted) return 'manual_stop';
    if (satisfies(out, targetGap)) return 'gap_target';
    return seconds === null ? 'unfinished' : 'time_limit';
}
