<script lang="ts">
    import { defaultPolicy, type SearchPolicy, type StopMode } from './lib/search';
    let { mode, policy = $bindable(defaultPolicy()) }: { mode: StopMode; policy?: SearchPolicy } =
        $props();
    const labels = {
        seconds: 'Seconds per run',
        minutes: 'Minutes per run',
        gap: 'Target gap (%)',
    };
</script>

<div class="limits" class:limited={mode !== 'manual'}>
    <label>
        Stop condition
        <select
            value={mode}
            onchange={(e) => {
                policy.mode = e.currentTarget.value as StopMode;
            }}
        >
            <option value="manual">Manual stop or proof</option>
            <option value="seconds">Seconds</option>
            <option value="minutes">Minutes</option>
            <option value="gap">Target gap</option>
        </select>
    </label>
    {#if mode !== 'manual'}
        <label>
            {labels[mode]}
            <input
                type="number"
                step="any"
                min={mode === 'gap' ? 0 : 0.001}
                required
                value={policy[mode]}
                oninput={(e) => {
                    policy.mode = mode;
                    policy[mode] = e.currentTarget.value
                        ? e.currentTarget.valueAsNumber
                        : undefined;
                }}
            />
        </label>
    {/if}
</div>
{#if mode === 'gap'}
    <div class="condition">
        Stop when the possible gain is at most this percentage. Use 0% for a proof.
    </div>
{/if}

<style>
    .limits {
        display: grid;
        gap: 8px;
        margin-bottom: 12px;
    }
    .limits.limited {
        grid-template-columns: minmax(0, 1fr) 108px;
    }
    label {
        margin: 0;
    }
</style>
