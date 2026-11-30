<script lang="ts">
  import { X } from '@lucide/svelte';
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import { Badge } from '#lib/components/ui/badge/index.ts';
  import { Button } from '#lib/components/ui/button/index.ts';
  import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
  import * as Field from '#lib/components/ui/field/index.ts';
  import * as Select from '#lib/components/ui/select/index.ts';
  import { notifyFormResult } from './form-feedback.js';

  type People = {
    users: { id: string; name: string; email: string }[];
    groups: { id: number; name: string }[];
  };

  let {
    id,
    owners,
    options,
    assetId,
  }: {
    id: string;
    owners: People & { creatorId: string | null; everyone: boolean };
    // null when the viewer cannot change owners.
    options: People | null;
    // Only for pages that hold several assets, such as the credential list.
    assetId?: string;
  } = $props();

  const current = $derived([
    ...owners.users.map((user) => `user:${user.id}`),
    ...owners.groups.map((group) => `group:${group.id}`),
  ]);
  let selected = $derived(current);
  let everyone = $derived(owners.everyone);
  let saving = $state(false);
  const changed = $derived(
    everyone !== owners.everyone ||
      selected.length !== current.length ||
      selected.some((value) => !current.includes(value)),
  );
  const userItems = $derived(
    (options?.users ?? []).map((user) => ({
      value: `user:${user.id}`,
      label: `${user.name} (${user.email})`,
      name: user.name,
    })),
  );
  const groupItems = $derived(
    (options?.groups ?? []).map((group) => ({
      value: `group:${group.id}`,
      label: `${group.name} (group)`,
      name: group.name,
    })),
  );
  const items = $derived([...userItems, ...groupItems]);
  const isSudo = $derived(
    Boolean(page.data.user?.isAdmin || page.data.user?.permissions.includes('sudo')),
  );
  const creator = $derived(owners.creatorId ? `user:${owners.creatorId}` : null);
  // The server enforces this too; only Sudo may remove the creator.
  const locked = (value: string) => !isSudo && value === creator;
</script>

{#if !options}
  <div class="flex flex-wrap items-center gap-1.5">
    {#if owners.everyone}
      <Badge variant="secondary">Everyone</Badge>
    {:else}
      {#each owners.users as user (user.id)}
        <Badge variant="secondary">{user.name}</Badge>
      {/each}
      {#each owners.groups as group (group.id)}
        <Badge variant="outline">{group.name}</Badge>
      {/each}
    {/if}
  </div>
{:else}
  <form
    method="POST"
    action="?/setOwners"
    class="grid gap-5"
    use:enhance={() => {
      saving = true;
      return async ({ result, update }) => {
        try {
          await update({ reset: false });
          notifyFormResult(result, { success: 'ownersMessage', error: 'ownersError' });
        } finally {
          saving = false;
        }
      };
    }}
  >
    {#if assetId}<input type="hidden" name="id" value={assetId} />{/if}
    {#each selected as value (value)}
      <input
        type="hidden"
        name={value.startsWith('user:') ? 'ownerUserId' : 'ownerGroupId'}
        value={value.slice(value.indexOf(':') + 1)}
      />
    {/each}

    <Field.Field orientation="horizontal" class="items-start">
      <Checkbox id={`${id}-everyone`} name="everyone" value="on" bind:checked={everyone} />
      <Field.FieldContent>
        <Field.FieldLabel for={`${id}-everyone`}>Everyone can see this</Field.FieldLabel>
        <Field.FieldDescription>
          Turn this off to limit it to the users and groups below.
        </Field.FieldDescription>
      </Field.FieldContent>
    </Field.Field>

    <Field.FieldSet>
      <Field.FieldLegend variant="label">Users and groups</Field.FieldLegend>
      <Field.FieldDescription>
        {everyone
          ? 'Kept for when you turn off Everyone.'
          : 'Only these users, their group members, and administrators can see this.'}
      </Field.FieldDescription>
      <div class="flex min-h-6 flex-wrap items-center gap-1.5">
        {#each selected as value (value)}
          {@const item = items.find((option) => option.value === value)}
          <Badge variant={value.startsWith('group:') ? 'outline' : 'secondary'}>
            {item?.name ?? 'Unknown'}{value === creator ? ' · creator' : ''}
            {#if !locked(value)}
              <button
                type="button"
                class="-mr-1 rounded-sm opacity-70 hover:opacity-100 focus-visible:opacity-100"
                aria-label={`Remove ${item?.name ?? 'entry'} from access`}
                onclick={() => (selected = selected.filter((entry) => entry !== value))}
              >
                <X size={12} aria-hidden="true" />
              </button>
            {/if}
          </Badge>
        {:else}
          <span class="text-sm text-muted-foreground">No users or groups.</span>
        {/each}
      </div>
      <Select.Root type="multiple" {items} bind:value={selected}>
        <Select.Trigger {id} class="w-full sm:w-72" aria-label="Users and groups">
          Add or remove users and groups
        </Select.Trigger>
        <Select.Content>
          <Select.Group>
            <Select.GroupHeading>Users</Select.GroupHeading>
            {#each userItems as item (item.value)}
              <Select.Item value={item.value} label={item.label} disabled={locked(item.value)} />
            {/each}
          </Select.Group>
          <Select.Group>
            <Select.GroupHeading>Groups</Select.GroupHeading>
            {#each groupItems as item (item.value)}
              <Select.Item value={item.value} label={item.label} />
            {:else}
              <Select.GroupHeading>No groups</Select.GroupHeading>
            {/each}
          </Select.Group>
        </Select.Content>
      </Select.Root>
    </Field.FieldSet>

    <div class="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <p class="text-xs text-muted-foreground">
        Permissions still decide what each person can change.
      </p>
      <Button type="submit" size="sm" disabled={!changed || saving}>
        {saving ? 'Saving…' : 'Save access'}
      </Button>
    </div>
  </form>
{/if}
