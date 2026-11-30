<script lang="ts">
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import FormSelect from '#lib/components/svelte/form-select.svelte';
  import { Field, FieldLabel } from '#lib/components/ui/field/index.ts';
  import { createColumnHelper, renderSnippet } from '@tanstack/svelte-table';
  import { Badge } from '#lib/components/ui/badge/index.ts';
  import { Button } from '#lib/components/ui/button/index.ts';
  import { Input } from '#lib/components/ui/input/index.ts';
  import { Spinner } from '#lib/components/ui/spinner/index.ts';
  import DataTable from '#lib/components/svelte/data-table.svelte';
  import type { DataTableFeatures } from '#lib/components/svelte/data-table-features.js';
  import { watchDeploymentUpdates } from '#lib/hooks/watch-deployment-updates.svelte.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  type Run = PageProps['data']['runs'][number];
  const column = createColumnHelper<DataTableFeatures, Run>();
  const columns = column.columns([
    column.accessor('slug', {
      id: 'deployment',
      header: 'Job ID',
      cell: ({ row }) => renderSnippet(deploymentLink, row.original),
    }),
    column.accessor('active', {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => renderSnippet(runStatus, row.original),
    }),
    column.accessor('certificateName', {
      header: 'Certificate',
      cell: ({ row }) => renderSnippet(certificateLink, row.original),
    }),
    column.accessor('submittedAt', {
      id: 'submitted',
      header: 'Submitted',
      cell: ({ row }) => renderSnippet(submitted, row.original),
    }),
    column.accessor('deployed', {
      id: 'hosts',
      header: 'Hosts deployed',
      cell: ({ row }) => renderSnippet(hostCount, row.original),
    }),
  ]);

  const views = [
    { value: 'all', label: 'All deployments' },
    { value: 'active', label: 'In progress' },
    { value: 'attention', label: 'Needs attention' },
    { value: 'deployed', label: 'Deployed' },
  ];

  function href(changes: { status?: string; page?: number }) {
    const status = 'status' in changes ? changes.status : data.status;
    const params = new URLSearchParams();
    if (data.search) params.set('q', data.search);
    if (status) params.set('status', status);
    if (changes.page && changes.page > 1) params.set('page', String(changes.page));
    const query = params.toString();
    return resolve('/deployments') + (query ? `?${query}` : '');
  }

  watchDeploymentUpdates(() =>
    Math.min(...data.runs.map(({ nextExpiryIn }) => nextExpiryIn ?? Infinity)),
  );
</script>

<svelte:head>
  <title>Deployments | CBP</title>
</svelte:head>

<section class="px-5 py-6 md:px-8" aria-labelledby="deployments-heading">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div class="grid gap-1">
      <h1 id="deployments-heading" class="font-heading text-xl font-semibold">Deployments</h1>
      <p class="text-xs text-muted-foreground">Review deployment activity and recovery status.</p>
    </div>
    <Button href={resolve('/certificates')}>Deploy a certificate</Button>
  </header>

  <div class="mt-6 mb-3 flex flex-wrap items-end gap-3">
    <form method="GET" role="search">
      {#if data.status}
        <input type="hidden" name="status" value={data.status} />
      {/if}
      <Input
        type="search"
        name="q"
        value={data.search}
        aria-label="Search deployments"
        placeholder="Search by job ID or certificate"
        class="w-64"
      />
    </form>
    <Field class="w-56">
      <FieldLabel for="deployment-view">Show</FieldLabel>
      <FormSelect
        id="deployment-view"
        name="status"
        items={views}
        value={data.status ?? 'all'}
        onValueChange={(value) =>
          goto(href({ status: value === 'all' ? undefined : value }))}
      />
    </Field>
  </div>

  <DataTable
    caption="Certificate deployment history"
    {columns}
    data={data.runs}
    rowKey={(run) => run.id}
    rowHeader="deployment"
    emptyMessage={data.search || data.status
      ? 'No deployments match these filters.'
      : 'No deployment runs have been recorded yet. Deploy one from a certificate page.'}
    tableClass="min-w-[56rem]"
  />

  {#if data.page > 1 || data.hasNext}
    <nav aria-label="Deployment pages" class="mt-4 flex items-center justify-end gap-2">
      {#if data.page > 1}
        <Button href={href({ page: data.page - 1 })} variant="outline" size="sm">Previous</Button>
      {/if}
      <span class="px-2 text-xs text-muted-foreground">Page {data.page}</span>
      {#if data.hasNext}
        <Button href={href({ page: data.page + 1 })} variant="outline" size="sm">Next</Button>
      {/if}
    </nav>
  {/if}
</section>

{#snippet deploymentLink(run: Run)}
  <a
    href={resolve('/deployments/[id]', { id: run.slug })}
    class="font-medium text-primary underline underline-offset-4 wrap-anywhere"
  >
    {run.slug}
  </a>
{/snippet}

{#snippet certificateLink(run: Run)}
  {#if run.certificateId}
    <a
      href={resolve('/certificates/[id]', { id: run.certificateId })}
      class="text-primary underline underline-offset-4 wrap-anywhere"
    >
      {run.certificateName}
    </a>
  {:else}
    {run.certificateName} <span class="text-muted-foreground">(removed)</span>
  {/if}
{/snippet}

{#snippet submitted(run: Run)}
  {#if run.submittedAt}
    <time datetime={run.submittedAt} title={run.submittedLabel}>{run.submittedAgo}</time>
  {:else}
    <span class="text-muted-foreground">—</span>
  {/if}
{/snippet}

{#snippet hostCount(run: Run)}
  <div class="flex items-center gap-3">
    <div class="h-1.5 w-20 bg-muted" aria-hidden="true">
      <div
        class={[
          'h-full',
          run.active ? 'bg-primary' : run.deployed === run.targets ? 'bg-success' : 'bg-destructive',
        ]}
        style:width={`${run.targets ? (run.deployed / run.targets) * 100 : 0}%`}
      ></div>
    </div>
    <span class="tabular-nums">{run.deployed} of {run.targets}</span>
  </div>
{/snippet}

{#snippet runStatus(run: Run)}
  {#if run.active}
    <Badge variant="outline">
      <Spinner data-icon="inline-start" aria-hidden="true" />In progress
    </Badge>
  {:else if !run.targets}
    <Badge variant="outline">Targets unavailable</Badge>
  {:else if run.deployed === run.targets}
    <Badge variant="success">Deployed</Badge>
  {:else}
    <Badge variant="destructive">Needs attention</Badge>
  {/if}
{/snippet}
