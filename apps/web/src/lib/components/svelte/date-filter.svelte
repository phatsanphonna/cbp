<script lang="ts">
  import { parseDate } from '@internationalized/date';
  import CalendarIcon from '@lucide/svelte/icons/calendar';
  import { Popover } from 'bits-ui';
  import { Button } from '#lib/components/ui/button/index.ts';
  import { Calendar } from '#lib/components/ui/calendar/index.ts';
  import { Field, FieldLabel } from '#lib/components/ui/field/index.ts';

  let { id, label, name, value = $bindable(''), min, max }: {
    id: string;
    label: string;
    name?: string;
    value?: string;
    min?: string;
    max?: string;
  } = $props();
  let open = $state(false);
  const initialDate = $derived(value || min || max);
</script>

<Field class="w-40 max-w-full">
  {#if name}<input type="hidden" {name} {value} />{/if}
  <FieldLabel for={id}>{label}</FieldLabel>
  <Popover.Root bind:open>
    <Popover.Trigger {id}>
      {#snippet child({ props })}
        <Button {...props} type="button" variant="outline" aria-label={`${label}: ${value || 'Choose date'}`}>
          <CalendarIcon data-icon="inline-start" />
          {value || 'Choose date'}
        </Button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="start" sideOffset={4} class="z-50 border bg-popover shadow-md">
        <Calendar
          type="single"
          calendarLabel={label}
          value={value ? parseDate(value) : undefined}
          placeholder={initialDate ? parseDate(initialDate) : undefined}
          minValue={min ? parseDate(min) : undefined}
          maxValue={max ? parseDate(max) : undefined}
          onValueChange={(date) => {
            value = date?.toString() ?? '';
            open = false;
          }}
        />
        {#if value}
          <Button variant="ghost" size="sm" onclick={() => { value = ''; open = false; }}>
            Clear date
          </Button>
        {/if}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
</Field>
