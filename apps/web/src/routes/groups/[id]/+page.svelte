<script lang="ts">
  import { ChevronLeft } from '@lucide/svelte';
  import { enhance, type SubmitFunction } from '$app/forms';
  import { resolve } from '$app/paths';
  import { toast } from 'svelte-sonner';
  import { notifyFormResult } from '#lib/components/svelte/form-feedback.js';
  import { Badge } from '#lib/components/ui/badge/index.ts';
  import { Button } from '#lib/components/ui/button/index.ts';
  import { Checkbox } from '#lib/components/ui/checkbox/index.ts';
  import * as Field from '#lib/components/ui/field/index.ts';
  import { Input } from '#lib/components/ui/input/index.ts';
  import type { PageProps } from './$types';

  // shortcut: renders at most this many matching users; add paging if searching is not enough.
  const visibleLimit = 50;

  let { data }: PageProps = $props();
  const group = $derived(data.group);
  const groupsPath = resolve('/groups');

  let savingName = $state(false);
  let savingMembers = $state(false);
  let savingPermissions = $state(false);

  const savedMembers = $derived(group.members.map((member) => member.userId));
  let members = $derived(savedMembers);
  let query = $state('');
  let membersOnly = $state(false);
  const membersChanged = $derived(
    members.length !== savedMembers.length ||
      members.some((userId) => !savedMembers.includes(userId)),
  );
  // Read-only viewers only see members; editors can pick from every user.
  const showAll = $derived(data.canManageGroups && !membersOnly);
  const matches = $derived.by(() => {
    const words = query.trim().toLowerCase();
    return data.users.filter(
      (user) =>
        (showAll || members.includes(user.id)) &&
        `${user.name} ${user.email}`.toLowerCase().includes(words),
    );
  });

  let permissions = $derived<string[]>(group.permissions);
  const grantedPermissions = $derived(
    data.permissions.filter((permission) => group.permissions.includes(permission.key)),
  );
  const permissionsChanged = $derived(
    permissions.length !== group.permissions.length ||
      permissions.some((key) => !group.permissions.includes(key)),
  );

  function toggleMember(userId: string, checked: boolean) {
    members = checked ? [...members, userId] : members.filter((id) => id !== userId);
  }

  function togglePermission(key: string, checked: boolean) {
    // Sudo already covers everything else.
    if (key === 'sudo' && checked) permissions = ['sudo'];
    else permissions = checked ? [...permissions, key] : permissions.filter((entry) => entry !== key);
  }

  function saveWith(message: string, setSaving: (saving: boolean) => void): SubmitFunction {
    return () => {
      setSaving(true);
      return async ({ result, update }) => {
        try {
          await update({ reset: false });
          if (result.type === 'success') toast.success(message);
          else notifyFormResult(result, {});
        } finally {
          setSaving(false);
        }
      };
    };
  }
</script>

<svelte:head>
  <title>{group.name} | Groups | CBP</title>
</svelte:head>

<section class="px-5 py-6 md:px-8" aria-labelledby="group-heading">
  <header class="flex flex-wrap items-start justify-between gap-4">
    <div class="grid min-w-0 gap-1">
      <h1 id="group-heading" class="font-heading text-xl font-semibold wrap-anywhere">
        {group.name}
      </h1>
      <p class="text-xs text-muted-foreground">
        {savedMembers.length}
        {savedMembers.length === 1 ? 'member' : 'members'} · {group.permissions.length}
        {group.permissions.length === 1 ? 'permission' : 'permissions'}
      </p>
    </div>
    <Button href={groupsPath} variant="link"><ChevronLeft data-icon="inline-start" aria-hidden="true" /> Back to groups</Button>
  </header>

  {#if data.canManageGroups}
    <section class="mt-6 border" aria-labelledby="details-heading">
      <h2 id="details-heading" class="border-b bg-muted px-4 py-3 text-sm font-medium">Details</h2>
      <form
        method="POST"
        action={`${groupsPath}?/rename`}
        class="flex flex-wrap items-end gap-3 p-4"
        use:enhance={saveWith('Group renamed.', (value) => (savingName = value))}
      >
        <input type="hidden" name="id" value={group.id} />
        <Field.Field class="min-w-60 flex-1 sm:max-w-xl">
          <Field.FieldLabel for="group-name" required>Group name</Field.FieldLabel>
          <Input id="group-name" name="name" value={group.name} maxlength={80} required />
        </Field.Field>
        <Button type="submit" disabled={savingName}>
          {savingName ? 'Saving…' : 'Save name'}
        </Button>
      </form>
    </section>
  {/if}

  <section class="mt-6 border" aria-labelledby="members-heading">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-4 py-3">
      <h2 id="members-heading" class="text-sm font-medium">Members</h2>
      <span class="text-xs text-muted-foreground">{members.length} selected</span>
    </div>
    <form
      method="POST"
      action={`${groupsPath}?/members`}
      class="grid gap-3 p-4"
      use:enhance={saveWith('Group members updated.', (value) => (savingMembers = value))}
    >
      <input type="hidden" name="id" value={group.id} />
      {#each members as userId (userId)}
        <input type="hidden" name="userId" value={userId} />
      {/each}

      <div class="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          class="w-full sm:w-80"
          placeholder="Search by name or email"
          aria-label="Search users"
          bind:value={query}
        />
        {#if data.canManageGroups}
          <div class="flex gap-1" role="group" aria-label="Show">
            <Button
              type="button"
              size="sm"
              variant={membersOnly ? 'ghost' : 'secondary'}
              aria-pressed={!membersOnly}
              onclick={() => (membersOnly = false)}
            >
              All users
            </Button>
            <Button
              type="button"
              size="sm"
              variant={membersOnly ? 'secondary' : 'ghost'}
              aria-pressed={membersOnly}
              onclick={() => (membersOnly = true)}
            >
              Members only
            </Button>
          </div>
        {/if}
      </div>

      <ul class="divide-y border" aria-label="Users">
        {#each matches.slice(0, visibleLimit) as user (user.id)}
          <li>
            {#if data.canManageGroups}
              <Field.Field orientation="horizontal" class="items-center px-3 py-2">
                <Checkbox
                  id={`member-${user.id}`}
                  checked={members.includes(user.id)}
                  onCheckedChange={(checked) => toggleMember(user.id, checked === true)}
                />
                <Field.FieldLabel
                  for={`member-${user.id}`}
                  class="flex min-w-0 flex-wrap gap-x-2 font-normal"
                >
                  <span class="wrap-anywhere">{user.name}</span>
                  <span class="text-xs text-muted-foreground wrap-anywhere">{user.email}</span>
                </Field.FieldLabel>
              </Field.Field>
            {:else}
              <div class="flex min-w-0 flex-wrap gap-x-2 px-3 py-2 text-sm">
                <span class="wrap-anywhere">{user.name}</span>
                <span class="text-xs text-muted-foreground wrap-anywhere">{user.email}</span>
              </div>
            {/if}
          </li>
        {:else}
          <li class="px-3 py-6 text-center text-sm text-muted-foreground">
            {query.trim() ? 'No users match that search.' : 'No members yet.'}
          </li>
        {/each}
      </ul>
      {#if matches.length > visibleLimit}
        <p class="text-xs text-muted-foreground">
          Showing {visibleLimit} of {matches.length} users. Search to narrow the list.
        </p>
      {/if}

      {#if data.canManageGroups}
        <div class="flex justify-end">
          <Button type="submit" size="sm" disabled={!membersChanged || savingMembers}>
            {savingMembers ? 'Saving…' : 'Save members'}
          </Button>
        </div>
      {/if}
    </form>
  </section>

  <section class="mt-6 border" aria-labelledby="permissions-heading">
    <h2 id="permissions-heading" class="border-b bg-muted px-4 py-3 text-sm font-medium">
      Permissions
    </h2>
    {#if data.canManagePermissions}
      <form
        method="POST"
        action={`${groupsPath}?/savePermissions`}
        class="grid gap-4 p-4"
        use:enhance={saveWith('Group permissions updated.', (value) => (savingPermissions = value))}
      >
        <input type="hidden" name="groupId" value={group.id} />
        <Field.FieldSet>
          <Field.FieldLegend class="sr-only">Permissions granted to every member</Field.FieldLegend>
          <div class="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {#each data.permissions as permission (permission.key)}
              <Field.Field orientation="horizontal" class="items-start">
                <Checkbox
                  id={`permission-${permission.key}`}
                  name="permission"
                  value={permission.key}
                  checked={permissions.includes(permission.key)}
                  onCheckedChange={(checked) => togglePermission(permission.key, checked === true)}
                  disabled={permission.key !== 'sudo' && permissions.includes('sudo')}
                />
                <Field.FieldLabel
                  for={`permission-${permission.key}`}
                  class="grid gap-1 font-normal"
                >
                  <span class="font-medium">{permission.label}</span>
                  <span class="text-xs text-muted-foreground">{permission.description}</span>
                </Field.FieldLabel>
              </Field.Field>
            {/each}
          </div>
        </Field.FieldSet>
        <div class="flex justify-end">
          <Button type="submit" size="sm" disabled={!permissionsChanged || savingPermissions}>
            {savingPermissions ? 'Saving…' : 'Save permissions'}
          </Button>
        </div>
      </form>
    {:else}
      <div class="flex flex-wrap gap-1.5 p-4">
        {#each grantedPermissions as permission (permission.key)}
          <Badge variant="outline">{permission.label}</Badge>
        {:else}
          <span class="text-sm text-muted-foreground">No permissions.</span>
        {/each}
      </div>
    {/if}
  </section>
</section>
