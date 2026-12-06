<script lang="ts">
  import Crosshair from '@lucide/svelte/icons/crosshair';
  import NumberField from '$lib/ui/NumberField.svelte';
  import { canGoToPoint } from '../lib/go-here';
  import { formatCombo } from '../lib/keys';
  import { machine } from '../state/machine.svelte';
  import { currentBed } from '../state/work-area';

  const bed = $derived(currentBed());
  const enabled = $derived(
    canGoToPoint({ connected: machine.connected, jobActive: machine.jobActive, canJog: true }),
  );
  const hint = $derived(
    !machine.connected
      ? 'Connect a machine first'
      : machine.jobActive
        ? 'Unavailable during a job'
        : machine.goHere
          ? 'Click the bed. Esc leaves.'
          : 'Move the head to a point with the laser off',
  );

  let x = $state(0);
  let y = $state(0);

  $effect(() => {
    const point = machine.aimBed;
    if (!point) return;
    x = point.x;
    y = point.y;
  });

  function toggle() {
    machine.setGoHere(!machine.goHere);
  }

  function go() {
    void machine.goToBed({ x, y }, 'field');
  }
</script>

<div class="go-here" data-testid="go-here">
  <div class="head">
    <button
      type="button"
      class="btn small"
      aria-pressed={machine.goHere}
      aria-label="Go here ({formatCombo('G')})"
      title={hint}
      disabled={!enabled}
      onclick={toggle}
      data-testid="go-here-toggle"><Crosshair size={14} />Go here</button
    >
    <span class="hint">{hint}</span>
  </div>
  <div class="fields">
    <NumberField
      label="X"
      hint="Bed X, in millimetres"
      unit="mm"
      min={0}
      max={bed.width}
      step={1}
      decimals={3}
      value={x}
      disabled={!enabled}
      onchange={(v) => (x = v)}
      testid="go-here-x"
      compact
    />
    <NumberField
      label="Y"
      hint="Bed Y, in millimetres"
      unit="mm"
      min={0}
      max={bed.height}
      step={1}
      decimals={3}
      value={y}
      disabled={!enabled}
      onchange={(v) => (y = v)}
      testid="go-here-y"
      compact
    />
    <button type="button" class="btn small go" disabled={!enabled} onclick={go} data-testid="go-here-go"
      >Go</button
    >
  </div>
</div>

<style>
  .go-here {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--ol-border);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .head .btn {
    flex-shrink: 0;
  }

  .head .btn[aria-pressed='true'] {
    border-color: var(--ol-signal);
    background: var(--ol-signal-tint);
    color: var(--ol-signal-text);
  }

  .hint {
    font-size: var(--ol-fs-xs);
    color: var(--ol-text-muted);
    line-height: 1.3;
  }

  .fields {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 8px;
    align-items: end;
  }

  .go {
    height: 30px;
  }
</style>
