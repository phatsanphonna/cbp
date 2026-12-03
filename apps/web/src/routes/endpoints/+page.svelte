<script lang="ts">
  import type { PageProps } from './$types';
  import { enhance } from '$app/forms';
  import { resolve } from '$app/paths';
  import { Badge } from '#lib/components/ui/badge/index.ts';
  import { Button } from '#lib/components/ui/button/index.ts';
  import * as AlertDialog from '#lib/components/ui/alert-dialog/index.ts';
  import * as Dialog from '#lib/components/ui/dialog/index.ts';
  import {
    Field,
    FieldDescription,
    FieldGroup,
    FieldLabel,
  } from '#lib/components/ui/field/index.ts';
  import { Input } from '#lib/components/ui/input/index.ts';
  import { createColumnHelper, renderSnippet } from '@tanstack/svelte-table';
  import DataTable from '#lib/components/svelte/data-table.svelte';
  import FormSelect from '#lib/components/svelte/form-select.svelte';
  import type { DataTableFeatures } from '#lib/components/svelte/data-table-features.js';
  import { untrack } from 'svelte';
  import { toast } from 'svelte-sonner';

  type Endpoint = PageProps['data']['endpoints'][number];
  let { data, form }: PageProps = $props();
  let adding = $state(false);
  let addOpen = $state(false);
  let removeOpen = $state(false);
  let removing = $state(false);
  let endpointToRemove: Endpoint | null = $state(null);
  const views = [
    { value: 'all', label: 'All endpoints' },
    { value: 'deployment', label: 'Deployment endpoints' },
    { value: 'monitored', label: 'Added endpoints' },
  ] as const;
  let view = $state<(typeof views)[number]['value']>('all');
  const endpoints = $derived(
    view === 'all'
      ? data.endpoints
      : data.endpoints.filter((item) => (item.monitoredId ? 'monitored' : 'deployment') === view),
  );
  $effect(() => {
    const result = form;
    untrack(() => {
      if (result?.success) toast.success(result.success);
      else if (result?.message) toast.error(result.message);
    });
  });
  const column = createColumnHelper<DataTableFeatures, Endpoint>();
  const columns = $derived(
    column.columns([
      column.accessor('status', {
        header: 'Status',
        cell: ({ row }) => renderSnippet(statusCell, row.original),
      }),
      column.accessor('endpoint', {
        header: 'Endpoint',
        cell: ({ row }) => renderSnippet(endpointCell, row.original),
        filterFn: (row, _column, query: string) =>
          [
            row.original.endpoint,
            row.original.detail,
            row.original.hostname,
            row.original.certificate,
          ].some((value) =>
            value.toLowerCase().includes(query.trim().toLowerCase()),
          ),
      }),
      column.accessor('source', { header: 'Source' }),
      column.accessor('certificate', {
        header: 'Certificate',
        cell: ({ row }) => renderSnippet(certificateCell, row.original),
      }),
      column.accessor('issuer', { header: 'Issuer' }),
      column.accessor('expires', { header: 'Expires' }),
      column.accessor('checked', { header: 'Last checked' }),
      ...(data.canManage
        ? [
            column.accessor('monitoredId', {
              header: 'Actions',
              cell: ({ row }) => renderSnippet(rowActions, row.original),
            }),
          ]
        : []),
    ]),
  );
</script>

<svelte:head>
  <title>Endpoints | CBP</title>
</svelte:head>

<section class="px-5 py-6 md:px-8" aria-labelledby="endpoints-heading">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div class="grid gap-1">
      <h1 id="endpoints-heading" class="font-heading text-xl font-semibold">Endpoints</h1>
      <p class="text-xs text-muted-foreground">Track the certificates your TLS endpoints serve.</p>
    </div>
    {#if data.canManage}
      <Button onclick={() => (addOpen = true)}>Add endpoint</Button>
    {/if}
  </header>

  <div class="mt-6">
    <DataTable
      caption="Monitored and deployment TLS endpoints"
      {columns}
      data={endpoints}
      rowKey={(item) => item.key}
      rowHeader="endpoint"
      filter={{ column: 'endpoint', label: 'Search endpoints or certificates' }}
      emptyMessage={endpoints.length
        ? 'No endpoints match your search.'
        : view === 'deployment'
          ? 'No certificates are deployed to an endpoint yet.'
          : view === 'monitored'
            ? 'No endpoints added yet.'
            : 'No endpoints yet. Add one, or deploy a certificate to a host.'}
      tableClass="min-w-[60rem]"
    >
      {#snippet toolbar()}
        <Field class="w-56">
          <FieldLabel for="endpoint-view">Show</FieldLabel>
          <FormSelect
            id="endpoint-view"
            name="view"
            items={[...views]}
            value={view}
            onValueChange={(value) => (view = value as typeof view)}
          />
        </Field>
      {/snippet}
    </DataTable>
  </div>
</section>

<Dialog.Root bind:open={addOpen}>
  <Dialog.Content class="sm:max-w-md">
    <Dialog.Header>
      <Dialog.Title>Add endpoint</Dialog.Title>
      <Dialog.Description>
        CBP checks the endpoint right away, then every hour, and raises alerts from 60 days before
        its certificate expires.
      </Dialog.Description>
    </Dialog.Header>
    <form
      method="POST"
      action="?/add"
      use:enhance={() => {
        adding = true;
        return async ({ result, update }) => {
          await update();
          adding = false;
          if (result.type === 'success') addOpen = false;
        };
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel for="endpoint-host" required>Hostname or IP address</FieldLabel>
          <Input
            id="endpoint-host"
            name="endpointHost"
            placeholder="www.example.com"
            spellcheck={false}
            autocapitalize="none"
            required
            maxlength={253}
          />
        </Field>
        <Field>
          <FieldLabel for="endpoint-port" required>Port</FieldLabel>
          <Input id="endpoint-port" name="port" type="number" min={1} max={65535} value={443} required />
        </Field>
        <Field>
          <FieldLabel for="endpoint-server-name">Server name (optional)</FieldLabel>
          <Input
            id="endpoint-server-name"
            name="serverName"
            placeholder="www.example.com"
            aria-describedby="endpoint-server-name-description"
            spellcheck={false}
            autocapitalize="none"
            maxlength={253}
          />
          <FieldDescription id="endpoint-server-name-description">
            Sent to the server and checked against the certificate. Use it to check one node by IP.
          </FieldDescription>
        </Field>
      </FieldGroup>
      <Dialog.Footer class="mt-5">
        <Dialog.Close>
          {#snippet child({ props })}
            <Button {...props} type="button" variant="outline">Cancel</Button>
          {/snippet}
        </Dialog.Close>
        <Button type="submit" disabled={adding}>{adding ? 'Checking…' : 'Add endpoint'}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={removeOpen}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Stop monitoring endpoint?</AlertDialog.Title>
      <AlertDialog.Description class="wrap-anywhere">
        {#if endpointToRemove}
          Stop monitoring {endpointToRemove.endpoint}{endpointToRemove.detail
            ? ` (${endpointToRemove.detail})`
            : ''}. Its expiry alerts will be resolved.
        {/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    {#if endpointToRemove?.monitoredId}
      <form
        method="POST"
        action="?/remove"
        use:enhance={() => {
          removing = true;
          return async ({ result, update }) => {
            await update();
            removing = false;
            if (result.type === 'success') removeOpen = false;
          };
        }}
      >
        <input type="hidden" name="id" value={endpointToRemove.monitoredId} />
        <AlertDialog.Footer>
          <AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
          <AlertDialog.Action type="submit" variant="destructive" disabled={removing}>
            {removing ? 'Removing…' : 'Stop monitoring'}
          </AlertDialog.Action>
        </AlertDialog.Footer>
      </form>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>

{#snippet endpointCell(endpoint: Endpoint)}
  <div class="grid">
    <span>{endpoint.endpoint}</span>
    {#if endpoint.detail}
      <span class="text-xs text-muted-foreground">{endpoint.detail}</span>
    {/if}
    {#if endpoint.hostname}
      <span class="text-xs text-muted-foreground">Host: {endpoint.hostname}</span>
    {/if}
  </div>
{/snippet}

{#snippet certificateCell(endpoint: Endpoint)}
  {#if endpoint.certificateId}
    <a
      class="text-primary underline underline-offset-4"
      href={resolve('/certificates/[id]', { id: endpoint.certificateId })}
    >
      {endpoint.certificate}
    </a>
  {:else}
    {endpoint.certificate}
  {/if}
{/snippet}

{#snippet statusCell(endpoint: Endpoint)}
  <Badge variant={endpoint.status.variant} title={endpoint.status.label}>
    {endpoint.status.label}
  </Badge>
{/snippet}

{#snippet rowActions(endpoint: Endpoint)}
  {#if endpoint.checkId}
    <div class="flex gap-2">
      <form method="POST" action="?/check" use:enhance>
        <input type="hidden" name="id" value={endpoint.checkId} />
        <Button
          type="submit"
          variant="outline"
          size="xs"
          aria-label={`Check ${endpoint.endpoint} now`}
        >
          Check now
        </Button>
      </form>
      {#if endpoint.monitoredId}
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={`Stop monitoring ${endpoint.endpoint}`}
          onclick={() => {
            endpointToRemove = endpoint;
            removeOpen = true;
          }}
        >
          Remove
        </Button>
      {/if}
    </div>
  {/if}
{/snippet}
