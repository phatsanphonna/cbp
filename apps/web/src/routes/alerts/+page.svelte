<script lang="ts">
  import type { PageProps } from './$types';
  import { matchesAlert, matchesAlertFilters } from './matches-alert.js';
  import FormSelect from '#lib/components/svelte/form-select.svelte';
  import { Field, FieldLabel } from '#lib/components/ui/field/index.ts';
  import DateFilter from '#lib/components/svelte/date-filter.svelte';
  import { enhance } from '$app/forms';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AlertSeverityBadge from '#lib/components/svelte/alert-severity-badge.svelte';
  import { Button } from '#lib/components/ui/button/index.ts';
  import { createColumnHelper, renderSnippet } from '@tanstack/svelte-table';
  import DataTable from '#lib/components/svelte/data-table.svelte';
  import type { DataTableFeatures } from '#lib/components/svelte/data-table-features.js';
  import { untrack } from 'svelte';
  import { toast } from 'svelte-sonner';

  let { data, form }: PageProps = $props();
  let severity = $state('all');
  let from = $state('');
  let to = $state('');
  const statusItems = [
    { value: 'all', label: 'All alerts' },
    { value: 'open', label: 'Open alerts' },
  ];
  const severityItems = [
    { value: 'all', label: 'All severities' },
    ...['Critical', 'High', 'Warning', 'Info'].map((value) => ({ value, label: value })),
  ];
  const alerts = $derived(data.alerts.filter((alert) => matchesAlertFilters(alert, severity, from, to)));
  $effect(() => {
    const result = form;
    untrack(() => {
      if (result?.success) toast.success(result.success);
      else if (result?.message) toast.error(result.message);
    });
  });
  const column = createColumnHelper<DataTableFeatures, PageProps['data']['alerts'][number]>();
  const columns = $derived(
    column.columns([
      column.accessor('severity', {
        header: 'Severity',
        cell: ({ getValue }) => renderSnippet(status, getValue()),
      }),
      column.accessor('message', { header: 'Alert' }),
      column.accessor('target', {
        header: 'Affected target',
        filterFn: (row, _column, query) => matchesAlert(row.original, query),
      }),
      column.accessor('detected', { header: 'Detected' }),
      column.accessor('status', { header: 'Status' }),
      ...(data.canManageAlerts
        ? [
            column.accessor('id', {
              header: 'Actions',
              cell: ({ row }) => renderSnippet(clearButton, row.original),
            }),
          ]
        : []),
    ]),
  );
</script>

<svelte:head>
  <title>Alerts | CBP</title>
</svelte:head>

<section class="px-5 py-6 md:px-8" aria-labelledby="alerts-heading">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div class="grid gap-1">
      <h1 id="alerts-heading" class="font-heading text-xl font-semibold">Alerts</h1>
      <p class="text-xs text-muted-foreground">
        Review certificate and host issues that need attention.
      </p>
    </div>
    <div class="flex items-center gap-3">
      <Button href={resolve('/alerts/channels')} variant="outline">Notification channels</Button>
    </div>
  </header>

  <div class="mt-6">
    <DataTable
      caption="Certificate and host alerts"
      {columns}
      data={alerts}
      rowKey={(item) => item.id}
      rowHeader="message"
      filter={{ column: 'target', label: 'Search message, target, or severity' }}
      emptyMessage={data.alerts.length
        ? 'No alerts match your filters.'
        : data.openOnly
          ? 'No open alerts.'
          : 'No alerts have been recorded.'}
      tableClass="min-w-[48rem]"
    >
      {#snippet toolbar()}
        <Field class="w-40">
          <FieldLabel for="alert-status">Status</FieldLabel>
          <FormSelect
            id="alert-status"
            name="status"
            items={statusItems}
            value={data.openOnly ? 'open' : 'all'}
            onValueChange={(value) =>
              goto(resolve('/alerts') + (value === 'open' ? '?status=open' : ''), {
                reset: false,
              })}
          />
        </Field>
        <Field class="w-40">
          <FieldLabel for="alert-severity">Severity</FieldLabel>
          <FormSelect id="alert-severity" name="severity" items={severityItems} bind:value={severity} />
        </Field>
        <DateFilter id="alert-from" label="Detected from" max={to} bind:value={from} />
        <DateFilter id="alert-to" label="Detected through" min={from} bind:value={to} />
        {#if severity !== 'all' || from || to}
          <Button variant="ghost" size="sm" onclick={() => { severity = 'all'; from = ''; to = ''; }}>
            Reset date and severity
          </Button>
        {/if}
      {/snippet}
    </DataTable>
  </div>
</section>

{#snippet status(value: PageProps['data']['alerts'][number]['severity'])}
  <AlertSeverityBadge severity={value} />
{/snippet}

{#snippet clearButton(alert: PageProps['data']['alerts'][number])}
  {#if alert.status === 'Open'}
    <form method="POST" action={data.openOnly ? '?/clear&status=open' : '?/clear'} use:enhance>
      <input type="hidden" name="id" value={alert.id} />
      <Button
        type="submit"
        variant="outline"
        size="xs"
        aria-label={`Clear alert for ${alert.target}`}
      >
        Clear
      </Button>
    </form>
  {/if}
{/snippet}
