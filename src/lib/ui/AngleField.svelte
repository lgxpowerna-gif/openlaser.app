<script lang="ts">
  import NumberField from './NumberField.svelte';

  let {
    label,
    value,
    min,
    max,
    step = 1,
    decimals = 1,
    onchange,
    testid,
    hint,
    disabled = false,
    unit = '°',
    compact = false,
  }: {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    decimals?: number;
    onchange: (value: number, live: boolean) => void;
    testid?: string;
    hint?: string;
    disabled?: boolean;
    unit?: string;
    compact?: boolean;
  } = $props();
</script>

<div class="angle" class:compact>
  <NumberField {label} {value} {min} {max} {step} {decimals} {onchange} {testid} {hint} {disabled} {unit} {compact} />
  <input
    type="range"
    {min}
    {max}
    {step}
    {value}
    {disabled}
    aria-label="{label} slider"
    data-testid={testid ? `${testid}-slider` : undefined}
    oninput={(e) => onchange(Number(e.currentTarget.value), true)}
    onchange={(e) => onchange(Number(e.currentTarget.value), false)}
  />
</div>

<style>
  .angle {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .angle.compact {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }

  input[type='range'] {
    width: 100%;
    margin: 0;
    accent-color: var(--ol-signal);
  }

  .compact input[type='range'] {
    width: 88px;
  }
</style>
